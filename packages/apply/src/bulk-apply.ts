/**
 * Bulk apply: record one application per posting, without opening a browser.
 *
 * The promise of the original idea is "apply to the highest matches, all at
 * once". This module does the recording half of that promise: it creates the
 * application rows for the top of the shortlist, attaches the tailored CV
 * variant that already exists for the posting, and reports every posting.
 *
 * What it deliberately does not do:
 *  - it never opens a browser and never touches a form (that is `prepare.ts`);
 *  - it never submits anything: the user stays in charge of the submit;
 *  - it never drops a posting silently: every selected posting ends up in the
 *    report with a status and a reason.
 *
 * A posting that already has an application is left alone. Re-running the
 * command must not rewrite the notes of an application the user already
 * worked on.
 */
import type { Sql } from "@jh/db";
import {
  currentMasterCv,
  findApplyTargets,
  findApplicationsByJobs,
  findVariantsForJobs,
  getUserSettings,
} from "@jh/db";
import { ensureMatchForJob, shortlistForCv } from "@jh/matching";
import { createApplication } from "@jh/tracking";

/** How many postings a bulk run records when the caller does not say. */
export const DEFAULT_BULK_APPLY_LIMIT = 20;
/** Absolute ceiling for one bulk run. */
export const MAX_BULK_APPLY_LIMIT = 100;

export type BulkApplyStatus = "created" | "existing" | "failed";

export interface BulkApplyItem {
  jobId: string;
  /** The application row; null when the run failed before creating one. */
  applicationId: string | null;
  title: string | null;
  company: string | null;
  jobUrl: string | null;
  status: BulkApplyStatus;
  /** The tailored CV attached to the application, when there is one. */
  cvVariantId: string | null;
  /** Match score (0..100) at the moment of the run. */
  matchScore: number | null;
  /** Why the posting was skipped or failed. */
  reason: string | null;
}

export interface BulkApplyInput {
  userId: string;
  /** Explicit posting ids. Wins over `top`. */
  jobIds?: string[];
  /** Take the top N postings of the shortlist (ordered by match score). */
  top?: number;
  /** Search query used to build the shortlist. */
  query?: string;
  /** Hard cap on how many postings are recorded. */
  limit?: number;
  /** How the application is made (url, email, manual, ...). */
  channel?: string;
}

export interface BulkApplyResult {
  /** How many postings the caller asked for. */
  requested: number;
  /** How many postings were actually attempted. */
  attempted: number;
  /** Postings that were requested but not attempted (capped, or unavailable). */
  dropped: number;
  created: number;
  /** Postings that already had an application. */
  existing: number;
  failed: number;
  /** Run-level notes, e.g. a shortlist that could not be built. */
  warnings: string[];
  items: BulkApplyItem[];
}

/** Clamp a requested size into 1..max. Anything unusable falls back to 1. */
export function clampApplySize(size: number | undefined, max: number): number {
  if (size === undefined || !Number.isFinite(size)) return 1;
  return Math.max(1, Math.min(Math.floor(size), max));
}

/** Remove duplicates and blanks while keeping the original order. */
export function dedupeApplyJobIds(ids: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Records an application for many postings and reports every one of them.
 *
 * Selection: an explicit list of posting ids, or the top of the shortlist
 * (which is ordered by match score — see `shortlistForCv`).
 */
export async function applyMany(
  sql: Sql,
  input: BulkApplyInput,
): Promise<BulkApplyResult> {
  const warnings: string[] = [];

  // `--max`/limit lowers the ceiling; the absolute ceiling is always applied.
  const limit = input.limit === undefined
    ? MAX_BULK_APPLY_LIMIT
    : clampApplySize(input.limit, MAX_BULK_APPLY_LIMIT);

  const explicit = dedupeApplyJobIds(input.jobIds ?? []);
  const requested = explicit.length > 0
    ? explicit.length
    : clampApplySize(input.top ?? DEFAULT_BULK_APPLY_LIMIT, MAX_BULK_APPLY_LIMIT);

  let selected: { jobId: string; matchScore: number | null }[] = [];
  if (explicit.length > 0) {
    selected = explicit.slice(0, limit).map((jobId) => ({ jobId, matchScore: null }));
  } else {
    const wanted = Math.min(requested, limit);
    try {
      const shortlist = await shortlistForCv(sql, input.userId, {
        query: input.query ?? "",
        limit: wanted,
      });
      selected = shortlist.map((item) => ({
        jobId: item.jobId,
        matchScore: item.match.score,
      }));
    } catch (err) {
      // A shortlist needs a master CV. Without one the run has nothing to
      // select from, but that must not look like a crash.
      warnings.push(
        `The shortlist could not be built: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const jobIds = selected.map((target) => target.jobId);
  const targets = await findApplyTargets(sql, jobIds);
  const alreadyApplied = await findApplicationsByJobs(sql, jobIds);

  // The tailored CV of the current master CV, when there is one.
  const master = await currentMasterCv(sql, input.userId);
  const variants = master
    ? await findVariantsForJobs(sql, master.id, jobIds)
    : new Map<string, string>();

  // The answers are copied into the application row: that is the snapshot the
  // form is filled from, and it makes a per-application answer possible later.
  const settings = await getUserSettings(sql, input.userId);
  const answers = settings.answers ?? {};

  const items: BulkApplyItem[] = [];
  for (const target of selected) {
    const row = targets.get(target.jobId);
    const item: BulkApplyItem = {
      jobId: target.jobId,
      applicationId: null,
      title: row?.title ?? null,
      company: row?.company ?? null,
      jobUrl: row?.url ?? null,
      status: "failed",
      cvVariantId: null,
      matchScore: target.matchScore,
      reason: null,
    };

    const existingId = alreadyApplied.get(target.jobId);
    if (existingId) {
      item.status = "existing";
      item.applicationId = existingId;
      item.reason = "This posting already has an application";
      items.push(item);
      continue;
    }

    try {
      const variantId = variants.get(target.jobId) ?? null;
      const match = await ensureMatchForJob(sql, input.userId, target.jobId).catch(() => null);

      const application = await createApplication(sql, {
        jobId: target.jobId,
        cvVariantId: variantId ?? undefined,
        matchId: match?.matchId,
        channel: input.channel,
        answers,
      });

      item.status = "created";
      item.applicationId = application.applicationId;
      item.cvVariantId = variantId;
      item.matchScore = match?.score ?? item.matchScore;
      if (!variantId) {
        item.reason = "No tailored CV for this posting (tailor it first)";
      }
    } catch (err) {
      // A failing posting must not cancel the rest of the run.
      item.status = "failed";
      item.reason = err instanceof Error ? err.message : String(err);
    }

    items.push(item);
  }

  return {
    requested,
    attempted: items.length,
    dropped: Math.max(0, requested - items.length),
    created: items.filter((item) => item.status === "created").length,
    existing: items.filter((item) => item.status === "existing").length,
    failed: items.filter((item) => item.status === "failed").length,
    warnings,
    items,
  };
}
