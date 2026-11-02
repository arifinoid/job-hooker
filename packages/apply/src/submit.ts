/**
 * The submit runner (JH-086): fill a form, press the button once, record what
 * the site said.
 *
 * This module is the business half. It decides *whether* an application may be
 * sent; `@jh/autofill/submit-form` is the hand that presses the button. The
 * rules are deliberately boring:
 *
 *  - nothing is sent without `confirm: true` from the caller;
 *  - only greenhouse.io, because that is the flow we can verify;
 *  - never twice: an application with `applied_at` is refused;
 *  - a daily cap, counted from the receipts, not from memory;
 *  - a refused or unconfirmed attempt is stored too — silence is not success.
 */
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { MasterCv } from "@jh/core";
import type { Sql } from "@jh/db";
import {
  countSubmissionsSince,
  currentMasterCv,
  decodePiiPayload,
  saveApplySubmission,
} from "@jh/db";
import {
  fillApplicationForm,
  isAllowedUrl,
  SUBMIT_HOSTS,
  submitApplicationForm,
  type FillReport,
  type SubmitFormReport,
} from "@jh/autofill";
import { renderPdf } from "@jh/renderer";
import { addOutcomeEvent, getApplication, updateApplication } from "@jh/tracking";
import { isBrowserMissing, loadPrepareTarget, type PrepareTarget } from "./prepare.ts";

/** How many applications may be sent per day, across every run. */
export const DAILY_SUBMIT_CAP = 20;
/** How many applications one command or one run may send. */
export const MAX_SUBMITS_PER_RUN = 10;

export type SubmitStatus =
  | "submitted"
  | "unconfirmed"
  | "blocked"
  | "incomplete"
  | "unavailable"
  | "failed"
  | "dry-run";

export interface SubmitInput {
  userId: string;
  applicationId?: string;
  jobId?: string;
  /**
   * The explicit consent of the caller. Without it nothing is clicked — the
   * runner refuses instead of guessing.
   */
  confirm: boolean;
  /** Fill and report, never click. */
  dryRun?: boolean;
  /** Where the resume and the confirmation screenshot are written. */
  outputDir?: string;
  /** How long to wait for the confirmation page. */
  confirmationTimeoutMs?: number;
  /** Overrides for the tests. */
  deps?: SubmitDeps;
}

export interface SubmitDeps {
  submitter?: (options: Parameters<typeof submitApplicationForm>[0]) => Promise<SubmitFormReport>;
  /** The fill-only pass a dry run uses; never clicks. */
  dryRunFiller?: (options: Parameters<typeof fillApplicationForm>[0]) => Promise<FillReport>;
  loadTarget?: (sql: Sql, input: SubmitInput) => Promise<PrepareTarget>;
  /** Writes the CV that is attached to the form; null when there is none. */
  resume?: (sql: Sql, input: SubmitInput, target: PrepareTarget) => Promise<string | null>;
  countToday?: (sql: Sql) => Promise<number>;
  save?: (sql: Sql, result: SubmitResult) => Promise<void>;
  /** The stored application: it tells us whether it was already sent. */
  application?: (
    sql: Sql,
    applicationId: string,
  ) => Promise<{ appliedAt: string | null } | null>;
  /** Records the send on the application row. */
  markApplied?: (sql: Sql, applicationId: string, at: string) => Promise<void>;
}

export interface SubmitResult {
  status: SubmitStatus;
  applicationId: string | null;
  jobId: string | null;
  title: string | null;
  company: string | null;
  formUrl: string | null;
  /** True only when the site confirmed the application. */
  submitted: boolean;
  confirmationText: string | null;
  confirmationPath: string | null;
  requiredMissing: string[];
  blockers: string[];
  filled: string[];
  uploaded: string[];
  reason: string | null;
  dryRun: boolean;
}

/** Thrown when a caller asks for a submit without saying yes. */
export class SubmitConsentError extends Error {
  constructor() {
    super("Refusing to submit: pass confirm: true to send an application.");
    this.name = "SubmitConsentError";
  }
}

/** Midnight of the server's day, the window the daily cap counts. */
export function startOfToday(now: Date = new Date()): Date {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  return start;
}

/** The output directory of the submit artifacts. */
export const DEFAULT_SUBMIT_DIR = "./var/artifacts";

/**
 * Writes the CV that goes with the application.
 *
 * The tailored variant wins when the application has one; otherwise the master
 * CV is used, because a form without a resume is not an application.
 */
async function writeResume(
  sql: Sql,
  input: SubmitInput,
  target: PrepareTarget,
): Promise<string | null> {
  const application = await getApplication(sql, target.applicationId);
  let cv: MasterCv | null = null;

  if (application?.cvVariantId) {
    const rows = await sql`
      SELECT data FROM cv_variant WHERE id = ${application.cvVariantId} LIMIT 1`;
    const stored = rows[0]?.data;
    if (stored !== undefined) cv = (await decodePiiPayload(stored)) as MasterCv;
  }
  if (!cv) {
    const master = await currentMasterCv(sql, input.userId);
    cv = (master?.data as MasterCv | undefined) ?? null;
  }
  if (!cv) return null;

  const path = join(
    input.outputDir ?? DEFAULT_SUBMIT_DIR,
    "submit",
    `${target.applicationId}.pdf`,
  );
  await mkdir(dirname(path), { recursive: true });
  await Bun.write(path, await renderPdf(cv));
  return path;
}

/** Stores the receipt of an attempt, confirmed or not. */
async function saveResult(sql: Sql, result: SubmitResult): Promise<void> {
  if (!result.applicationId || !result.formUrl) return;
  await saveApplySubmission(sql, {
    applicationId: result.applicationId,
    formUrl: result.formUrl,
    submittedAt: result.submitted ? new Date().toISOString() : null,
    submission: { ...result },
    confirmationPath: result.confirmationPath,
  });
}

/**
 * Sends one application.
 *
 * Every early return is a refusal that is stored as well: a run that stops on
 * an empty required field must leave a trace the user can read later.
 */
export async function submitApplication(
  sql: Sql,
  input: SubmitInput,
): Promise<SubmitResult> {
  if (input.confirm !== true && input.dryRun !== true) throw new SubmitConsentError();

  const loadTarget =
    input.deps?.loadTarget ??
    ((s: Sql, i: SubmitInput) =>
      loadPrepareTarget(s, {
        userId: i.userId,
        applicationId: i.applicationId,
        jobId: i.jobId,
      }));
  const target = await loadTarget(sql, input);
  const base: SubmitResult = {
    status: "blocked",
    applicationId: target.applicationId,
    jobId: target.jobId,
    title: target.title,
    company: target.company,
    formUrl: target.url,
    submitted: false,
    confirmationText: null,
    confirmationPath: null,
    requiredMissing: [],
    blockers: [],
    filled: [],
    uploaded: [],
    reason: null,
    dryRun: input.dryRun === true,
  };

  const finish = async (result: SubmitResult): Promise<SubmitResult> => {
    await (input.deps?.save ?? saveResult)(sql, result);
    return result;
  };

  if (!isAllowedUrl(target.url, SUBMIT_HOSTS)) {
    return finish({
      ...base,
      reason: `Auto-submit is only enabled for ${SUBMIT_HOSTS.join(", ")}. Open this form yourself.`,
    });
  }

  const application = await (input.deps?.application ?? getApplication)(
    sql,
    target.applicationId,
  );
  if (application?.appliedAt) {
    return finish({
      ...base,
      reason: `This application was already submitted on ${application.appliedAt}.`,
    });
  }

  const today = await (input.deps?.countToday ?? ((s: Sql) => countSubmissionsSince(s, startOfToday())))(sql);
  if (today >= DAILY_SUBMIT_CAP) {
    return finish({
      ...base,
      reason: `The daily cap of ${DAILY_SUBMIT_CAP} submissions is reached.`,
    });
  }

  const resumePath = await (input.deps?.resume ?? writeResume)(sql, input, target);
  if (!resumePath) {
    return finish({
      ...base,
      status: "incomplete",
      reason: "There is no CV to attach. Upload a master CV first.",
    });
  }

  const screenshotPath = join(
    input.outputDir ?? DEFAULT_SUBMIT_DIR,
    "autofill",
    `${target.applicationId}.png`,
  );
  await mkdir(dirname(screenshotPath), { recursive: true });

  if (input.dryRun) {
    try {
      // A dry run means "do not send", not "do not fill": the fill is the part
      // that proves the page still matches our field mapping, and it writes
      // nothing on the employer's side.
      const report = await (input.deps?.dryRunFiller ?? fillApplicationForm)({
        url: target.url,
        values: target.values,
        resumePath,
        screenshotPath,
      });
      return finish({
        ...base,
        status: "dry-run",
        filled: report.filled,
        uploaded: report.uploaded,
        requiredMissing: report.requiredMissing,
        blockers: report.blockers,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return finish({
        ...base,
        status: isBrowserMissing(message) ? "unavailable" : "failed",
        reason: message,
      });
    }
  }

  let report: SubmitFormReport;
  try {
    report = await (input.deps?.submitter ?? submitApplicationForm)({
      url: target.url,
      values: target.values,
      resumePath,
      screenshotPath,
      confirmationScreenshotPath: join(
        input.outputDir ?? DEFAULT_SUBMIT_DIR,
        "confirmation",
        `${target.applicationId}.png`,
      ),
      confirmationTimeoutMs: input.confirmationTimeoutMs,
      confirm: true,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return finish({
      ...base,
      status: isBrowserMissing(message) ? "unavailable" : "failed",
      reason: message,
    });
  }

  const result: SubmitResult = {
    ...base,
    status: report.status,
    submitted: report.submitted,
    confirmationText: report.confirmationText,
    confirmationPath: report.confirmationScreenshotPath,
    requiredMissing: report.requiredMissing,
    blockers: report.blockers,
    filled: report.filled,
    uploaded: report.uploaded,
    reason: report.reason,
  };

  if (result.submitted) {
    const at = new Date().toISOString();
    if (input.deps?.markApplied) {
      await input.deps.markApplied(sql, target.applicationId, at);
    } else {
      await updateApplication(sql, target.applicationId, { status: "applied", appliedAt: at });
      await addOutcomeEvent(sql, {
        applicationId: target.applicationId,
        kind: "applied",
        raw: { via: "auto-submit", url: target.url },
      });
    }
  }

  return finish(result);
}
