/**
 * Bulk tailoring: N postings → N cv_variants.
 *
 * The rules the bulk path must not break:
 *  - one failing posting never cancels the others;
 *  - every posting ends up in the report with a status, so the caller can
 *    print a summary instead of guessing what happened;
 *  - a hard cap keeps a bulk run from turning into a runaway job;
 *  - a posting that already has a variant for the current master CV is
 *    skipped, so re-running the same bulk command does not duplicate work
 *    (and does not pay for the LLM twice — the llm_cache is keyed on the
 *    request, so an identical run is free anyway).
 */
import type { Sql } from "@jh/db";
import { currentMasterCv, findJobSummaries, findVariantsForJobs } from "@jh/db";
import { scoreMatchForJob, shortlistForCv } from "@jh/matching";
import type { LlmDeps } from "@jh/llm";
import { tailorForJob } from "./tailor.ts";

/** How many postings a bulk run tailors when the caller does not say. */
export const DEFAULT_BULK_TAILOR_LIMIT = 20;
/** Absolute ceiling for one bulk run. */
export const MAX_BULK_TAILOR_LIMIT = 100;

export type BulkTailorStatus = "ok" | "skipped" | "failed";

export interface BulkTailorItem {
  jobId: string;
  title: string;
  company: string | null;
  status: BulkTailorStatus;
  /** The saved cv_variant; also set for a skipped posting (the existing one). */
  variantId: string | null;
  /** Keyword coverage of the master CV against the posting (0..1). */
  coverageScore: number | null;
  /** Match score (0..100). */
  matchScore: number | null;
  /** How many anti-fabrication violations the verifier reported. */
  violations: number;
  /** Why the posting was skipped or failed. */
  reason: string | null;
}

export interface BulkTailorInput {
  userId: string;
  /** Explicit posting ids. Wins over `top`. */
  jobIds?: string[];
  /** Take the top N postings of the shortlist (ordered by match score). */
  top?: number;
  /** Search query for the shortlist selection. */
  query?: string;
  /** Hard cap on how many postings are tailored. */
  limit?: number;
  deterministicOnly?: boolean;
  maxBulletsPerRole?: number;
  /** Tailor again even when the posting already has a variant. */
  force?: boolean;
  deps?: LlmDeps;
  onProgress?: (done: number, total: number, item: BulkTailorItem) => void;
}

export interface BulkTailorResult {
  /** How many postings the caller asked for. */
  requested: number;
  /** How many postings were actually attempted. */
  attempted: number;
  /** Postings that were requested but not attempted (capped, or unavailable). */
  dropped: number;
  succeeded: number;
  skipped: number;
  failed: number;
  items: BulkTailorItem[];
}

/** Clamp a requested size into 1..max. Anything unusable falls back to 1. */
export function clampBulkSize(size: number | undefined, max: number): number {
  if (size === undefined || !Number.isFinite(size)) return 1;
  return Math.max(1, Math.min(Math.floor(size), max));
}

/** Remove duplicates and blanks while keeping the original order. */
export function dedupeJobIds(ids: string[]): string[] {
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
 * Tailor the CV for many postings and report every one of them.
 *
 * Selection: an explicit list of posting ids, or the top of the shortlist
 * (which is ordered by match score — see `shortlistForCv`).
 */
export async function tailorMany(
  sql: Sql,
  input: BulkTailorInput,
): Promise<BulkTailorResult> {
  const master = await currentMasterCv(sql, input.userId);
  if (!master) throw new Error("No master CV found");

  // `--max`/limit lowers the ceiling; the absolute ceiling is always applied.
  const limit = input.limit === undefined
    ? MAX_BULK_TAILOR_LIMIT
    : clampBulkSize(input.limit, MAX_BULK_TAILOR_LIMIT);

  const explicit = dedupeJobIds(input.jobIds ?? []);
  const requested = explicit.length > 0
    ? explicit.length
    : clampBulkSize(input.top ?? DEFAULT_BULK_TAILOR_LIMIT, MAX_BULK_TAILOR_LIMIT);

  let selected: { jobId: string; matchScore: number | null }[] = [];
  if (explicit.length > 0) {
    selected = explicit.slice(0, limit).map((jobId) => ({ jobId, matchScore: null }));
  } else {
    const wanted = Math.min(requested, limit);
    // Ask for a wider slice than needed: a posting without a description cannot
    // be tailored, and it should not eat a slot of the top N.
    const shortlist = await shortlistForCv(sql, input.userId, {
      query: input.query ?? "",
      limit: Math.min(wanted * 2, 200),
    });
    selected = shortlist
      .filter((item) => (item.description ?? "").trim().length > 0)
      .slice(0, wanted)
      .map((item) => ({
        jobId: item.jobId,
        matchScore: item.match.score,
      }));
  }

  const jobIds = selected.map((target) => target.jobId);
  const summaries = await findJobSummaries(sql, jobIds);
  const existing = input.force
    ? new Map<string, string>()
    : await findVariantsForJobs(sql, master.id, jobIds);

  const items: BulkTailorItem[] = [];
  for (const [index, target] of selected.entries()) {
    const summary = summaries.get(target.jobId);
    const item: BulkTailorItem = {
      jobId: target.jobId,
      title: summary?.title ?? "(unknown posting)",
      company: summary?.company ?? null,
      status: "failed",
      variantId: null,
      coverageScore: null,
      matchScore: target.matchScore,
      violations: 0,
      reason: null,
    };

    const priorVariant = existing.get(target.jobId);
    if (priorVariant) {
      item.status = "skipped";
      item.variantId = priorVariant;
      item.reason = "This posting already has a variant for the current master CV";
    } else {
      try {
        const result = await tailorForJob(sql, {
          userId: input.userId,
          jobRef: target.jobId,
          deps: input.deps,
          deterministicOnly: input.deterministicOnly,
          maxBulletsPerRole: input.maxBulletsPerRole,
        });
        item.status = "ok";
        item.variantId = result.variantId;
        item.coverageScore = result.coverage.score;
        item.violations = result.violations.length;
        item.title = result.job.title;
        item.company = result.job.company;
      } catch (err) {
        // A failing posting must not cancel the rest of the run.
        item.status = "failed";
        item.reason = err instanceof Error ? err.message : String(err);
      }
    }

    if (item.status !== "failed") {
      try {
        const scored = await scoreMatchForJob(sql, input.userId, target.jobId);
        item.matchScore = scored.match.score;
      } catch {
        // The match score is a nice-to-have; the variant is what matters.
      }
    }

    items.push(item);
    input.onProgress?.(index + 1, selected.length, item);
  }

  return {
    requested,
    attempted: items.length,
    dropped: Math.max(0, requested - items.length),
    succeeded: items.filter((i) => i.status === "ok").length,
    skipped: items.filter((i) => i.status === "skipped").length,
    failed: items.filter((i) => i.status === "failed").length,
    items,
  };
}
