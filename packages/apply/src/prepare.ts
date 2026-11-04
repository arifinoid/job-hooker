/**
 * The autofill runner: fill the ATS form of an application and stop at the
 * review page.
 *
 * This is the only place that turns an application into a prepared form. The
 * rules it must never break:
 *  - the submit control is never clicked (the filler only writes into fields);
 *  - `stoppedAtReview` is always true;
 *  - a field without an answer stays empty and is reported;
 *  - a host outside the allowlist is never opened.
 *
 * The runner is split in two so it can be tested without a browser: the
 * decision-making (which form, which values, which screenshot) lives here, and
 * the actual filling is delegated to an injectable `filler`.
 */
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Sql } from "@jh/db";
import {
  bankAnswersFor,
  currentMasterCv,
  decodePiiPayload,
  findApplyTargets,
  getUserSettings,
  saveApplyPreparation,
  touchAnswerBank,
} from "@jh/db";
import {
  ALLOWED_HOSTS,
  buildFieldValues,
  fillApplicationForm,
  followApplyLink,
  isAllowedUrl,
  type ApplyLinkResult,
  type BankAnswer,
  type FieldValues,
  type FillOptions,
  type FillReport,
} from "@jh/autofill";
import type { MasterCv } from "@jh/core";
import { renderPdf } from "@jh/renderer";
import {
  createApplication,
  getApplication,
  getApplicationByJob,
  parseAnswers,
  updateApplication,
  type ApplicationAnswers,
} from "@jh/tracking";

/** The function that fills a form. Replaced in tests; never clicks. */
export type Filler = (options: FillOptions) => Promise<FillReport>;

/** Where the review screenshots are written. */
export const DEFAULT_OUTPUT_DIR = "./var/artifacts";

export type PrepareStatus =
  /** The form was filled and the review screenshot was taken. */
  | "prepared"
  /** The host is not in the allowlist, so nothing was opened. */
  | "blocked"
  /** No browser is available on this machine, so nothing was filled. */
  | "unavailable"
  /** Something else went wrong. */
  | "failed";

/** Everything the runner needs to fill one form. */
export interface PrepareTarget {
  applicationId: string;
  jobId: string;
  title: string | null;
  company: string | null;
  /** The URL of the form to open. */
  url: string;
  /** The values to write, derived from the CV and the answers. */
  values: FieldValues;
  /** Stored answers for the questions the field patterns do not know. */
  bank: BankAnswer[];
  /**
   * A rendered CV to attach to the form's resume input. Prefers the tailored
   * variant recorded on the application, falling back to the master CV. When no
   * rendering is available (or rendering failed) this stays undefined and the
   * resume input is left alone (JH-098).
   */
  resumePath?: string;
}

export interface PrepareResult {
  status: PrepareStatus;
  applicationId: string | null;
  jobId: string | null;
  title: string | null;
  company: string | null;
  /** The URL that was (or would have been) opened. */
  formUrl: string | null;
  /**
   * The posting URL when the form was found by following its "Apply" control
   * (JH-093), otherwise null.
   */
  resolvedFrom: string | null;
  /** One-line summary of the fill plan. */
  summary: string;
  /** Texts of the fields that were written. */
  filled: string[];
  /** Texts of the fields that were left empty. */
  skipped: string[];
  /** Field texts that could not be mapped to anything. */
  unknown: string[];
  /** The submit controls that were deliberately left alone. */
  submitControls: string[];
  /** Where the review screenshot was written. */
  screenshotPath: string | null;
  /** Always true: the runner stops at the review page. */
  stoppedAtReview: true;
  /** Why the form was not filled. */
  reason: string | null;
}

export interface PrepareInput {
  userId: string;
  /** The application to prepare. */
  applicationId?: string;
  /** The posting to prepare (creates the application when it is missing). */
  jobId?: string;
  /** Use this URL instead of the one the posting was seen on. */
  url?: string;
  /** Report what would happen without writing anything. */
  dryRun?: boolean;
  /** Where the screenshots are written. */
  outputDir?: string;
  /** Extra hosts that may be opened on top of the ATS allowlist. */
  allowedHosts?: readonly string[];
  /** Overrides for the tests. */
  deps?: PrepareDeps;
}

export interface PrepareDeps {
  filler?: Filler;
  /** Loads the application and the values to fill. */
  loadTarget?: (sql: Sql, input: PrepareInput) => Promise<PrepareTarget>;
  /** Stores the report. */
  saveReport?: (sql: Sql, result: PrepareResult) => Promise<void>;
  /** Follows one "Apply" hop when the posting URL is not an ATS. */
  followApply?: (url: string, allowedHosts: readonly string[]) => Promise<ApplyLinkResult>;
}

/** The URL of the first source that saw a posting. */
async function findJobUrl(sql: Sql, jobId: string): Promise<string | null> {
  const targets = await findApplyTargets(sql, [jobId]);
  return targets.get(jobId)?.url ?? null;
}

/** The answers of one application: the global ones, overridden per application. */export function mergeAnswers(
  global: Record<string, unknown> | undefined,
  perApplication: Record<string, unknown> | undefined,
): ApplicationAnswers {
  const merged = { ...(global ?? {}), ...(perApplication ?? {}) };
  try {
    return parseAnswers(merged);
  } catch {
    // A stored answer with the wrong type must not break the whole run: the
    // global answers are still usable.
    try {
      return parseAnswers(global ?? {});
    } catch {
      return parseAnswers({});
    }
  }
}

/**
 * Renders the CV to attach to the form's resume input.
 *
 * The variant recorded on the application is preferred (it is the tailored CV
 * the user actually wants to send); when there is none the active master CV is
 * used. Rendering needs a browser, so any failure degrades to "no attachment"
 * rather than failing the whole preparation (JH-098).
 */
async function resolveResumePath(
  sql: Sql,
  opts: {
    variantId: string | null;
    master: { id: string; data: unknown } | null;
    applicationId: string;
    outputDir: string;
  },
): Promise<string | undefined> {
  let cv: MasterCv | null = null;
  if (opts.variantId) {
    const rows = await sql`SELECT data FROM cv_variant WHERE id = ${opts.variantId} LIMIT 1`;
    if (rows.length > 0) {
      cv = (await decodePiiPayload(rows[0]!.data)) as MasterCv;
    }
  }
  if (!cv && opts.master?.data) cv = opts.master.data as MasterCv;
  if (!cv) return undefined;

  const pdf = await renderPdf(cv);
  const dir = join(opts.outputDir, "autofill", "resume");
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${opts.applicationId}.pdf`);
  await Bun.write(file, pdf);
  return file;
}

/** Loads the application, the CV and the answers, and builds the values. */
export async function loadPrepareTarget(
  sql: Sql,
  input: PrepareInput,
): Promise<PrepareTarget> {
  const application = input.applicationId
    ? await getApplication(sql, input.applicationId)
    : input.jobId
      ? await getApplicationByJob(sql, input.jobId)
      : null;

  let applicationId = application?.applicationId ?? null;
  let jobId = application?.jobId ?? input.jobId ?? null;

  if (!applicationId && jobId) {
    // Preparing a form for a posting that has no application yet: record it
    // first, so the form has something to hang on.
    const created = await createApplication(sql, {
      jobId,
      channel: "url",
    });
    applicationId = created.applicationId;
  }

  if (!applicationId || !jobId) {
    throw new Error("Specify the application to prepare: an application id or a job id");
  }

  const url = input.url ?? application?.jobUrl ?? (await findJobUrl(sql, jobId));
  if (!url) {
    throw new Error("This posting has no URL to open");
  }

  const master = await currentMasterCv(sql, input.userId);
  const settings = await getUserSettings(sql, input.userId);
  const answers = mergeAnswers(settings.answers, application?.answers);
  const values = buildFieldValues(master?.data as never, answers);
  const bank = await bankAnswersFor(sql, input.userId);

  // Render the CV to attach. Skipped on dry runs so no browser is launched just
  // to report what would happen; degraded to undefined if rendering fails.
  let resumePath: string | undefined;
  if (!input.dryRun) {
    resumePath = await resolveResumePath(sql, {
      variantId: application?.cvVariantId ?? null,
      master,
      applicationId,
      outputDir: input.outputDir ?? DEFAULT_OUTPUT_DIR,
    }).catch(() => undefined);
  }

  return {
    applicationId,
    jobId,
    title: application?.jobTitle ?? null,
    company: application?.jobCompany ?? null,
    url,
    values,
    bank,
    resumePath,
  };
}

/** True when the failure means "there is no browser on this machine". */
export function isBrowserMissing(message: string): boolean {
  return message.includes("Chromium is not installed");
}

/**
 * The real hop, with an escape hatch for environments that must not start a
 * browser (the test suite sets APPLY_FOLLOW_HOP=0).
 */
function defaultFollowApply(
  url: string,
  allowedHosts: readonly string[],
): Promise<ApplyLinkResult> {
  if (process.env.APPLY_FOLLOW_HOP === "0") {
    return Promise.resolve({
      url: null,
      control: null,
      reason: "Following the apply link is disabled in this environment (APPLY_FOLLOW_HOP=0).",
    });
  }
  return followApplyLink({ url, allowedHosts });
}

/** A result for a form that was never filled. */
function unfilledResult(
  target: PrepareTarget,
  options: { status: PrepareStatus; formUrl: string; reason: string },
): PrepareResult {
  return {
    status: options.status,
    applicationId: target.applicationId,
    jobId: target.jobId,
    title: target.title,
    company: target.company,
    formUrl: options.formUrl,
    resolvedFrom: null,
    summary: "Nothing was filled",
    filled: [],
    skipped: [],
    unknown: [],
    submitControls: [],
    screenshotPath: null,
    stoppedAtReview: true,
    reason: options.reason,
  };
}

/**
 * Fills the ATS form of one application and stops at the review page.
 *
 * The report is stored so the review page can show it after the browser is
 * closed. The application status is NOT changed: the form was prepared, not
 * submitted, so calling it "applied" would be a lie.
 */
/**
 * Whether the posting URL still needs an "Apply" hop before it can be filled.
 *
 * True when the host is off the allowlist (the generic aggregator case,
 * JH-093), and also for Ashby: its posting URL renders the job description and
 * only reveals the application form after the Apply control is clicked, even
 * though the host itself is an allowed ATS (JH-098). Boards whose posting URL is
 * already the form (Greenhouse, Lever) return false, so no extra browser hop is
 * launched for them.
 */
function needsApplyHop(url: string, allowedHosts: readonly string[]): boolean {
  if (!isAllowedUrl(url, allowedHosts)) return true;
  try {
    const parsed = new URL(url);
    if (/ashbyhq\.com$/i.test(parsed.hostname) && !/\/application($|\/)/i.test(parsed.pathname)) {
      return true;
    }
  } catch {
    // Unparseable URLs are rejected by the allowlist check below.
  }
  return false;
}

export async function prepareApplication(
  sql: Sql,
  input: PrepareInput,
): Promise<PrepareResult> {
  const filler = input.deps?.filler ?? fillApplicationForm;
  const loadTarget = input.deps?.loadTarget ?? loadPrepareTarget;
  const allowedHosts = input.allowedHosts ?? ALLOWED_HOSTS;

  const target = await loadTarget(sql, input);

  // Resolve the real application form behind the posting URL. Most postings
  // already link straight to the form, but some boards (Ashby) render the
  // description at the posting URL and only reveal the form after the "Apply"
  // control is clicked. followApplyLink is the only module allowed to click that
  // control (JH-093/JH-098); it returns the allowlisted form URL. When it finds
  // no form (the URL is already the form, e.g. a direct Greenhouse/Lever URL) we
  // keep the URL we were given.
  let formUrl = target.url;
  let resolvedFrom: string | null = null;

  if (needsApplyHop(formUrl, allowedHosts)) {
    const followApply: (url: string, allowedHosts: readonly string[]) => Promise<ApplyLinkResult> =
      input.deps?.followApply ?? defaultFollowApply;
    let hop: ApplyLinkResult;
    try {
      hop = await followApply(target.url, allowedHosts);
    } catch (err) {
      // The hop could not run (no browser, a launch failure, a network error).
      // Nothing was opened, so the honest outcome is the same as a blocked
      // host: this form has to be opened by hand. The reason keeps the detail.
      const message = err instanceof Error ? err.message : String(err);
      const result = unfilledResult(target, {
        status: "blocked",
        formUrl: target.url,
        reason: `Could not find the form behind ${target.url}: ${message}`,
      });
      await (input.deps?.saveReport ?? saveReportToDb)(sql, result);
      return result;
    }

    if (hop.url) {
      // The hop resolved a form; it must be on the allowlist before we open it.
      if (!isAllowedUrl(hop.url, allowedHosts)) {
        const result = unfilledResult(target, {
          status: "blocked",
          formUrl: target.url,
          reason:
            hop.reason ??
            `Refusing to open ${hop.url}: only ${allowedHosts.join(", ")} are allowed. ` +
              "Open the form by hand and fill it yourself.",
        });
        await (input.deps?.saveReport ?? saveReportToDb)(sql, result);
        return result;
      }
      resolvedFrom = target.url;
      formUrl = hop.url;
    } else if (!isAllowedUrl(target.url, allowedHosts)) {
      // The hop found nothing and the original URL is itself off-limits.
      const result = unfilledResult(target, {
        status: "blocked",
        formUrl: target.url,
        reason:
          hop.reason ??
          `Refusing to open ${target.url}: only ${allowedHosts.join(", ")} are allowed. ` +
            "Open the form by hand and fill it yourself.",
      });
      await (input.deps?.saveReport ?? saveReportToDb)(sql, result);
      return result;
    }
    // hop.url is null but target.url is allowed: keep target.url as the form.
  }

  const screenshotPath = join(
    input.outputDir ?? DEFAULT_OUTPUT_DIR,
    "autofill",
    `${target.applicationId}.png`,
  );
  await mkdir(dirname(screenshotPath), { recursive: true });

  let report: FillReport;
  try {
    report = await filler({
      url: formUrl,
      values: target.values,
      screenshotPath,
      allowedHosts,
      dryRun: input.dryRun,
      bank: target.bank,
      company: target.company,
      resumePath: target.resumePath,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const result: PrepareResult = {
      status: isBrowserMissing(message) ? "unavailable" : "failed",
      applicationId: target.applicationId,
      jobId: target.jobId,
      title: target.title,
      company: target.company,
      formUrl,
      resolvedFrom,
      summary: "Nothing was filled",
      filled: [],
      skipped: [],
      unknown: [],
      submitControls: [],
      screenshotPath: null,
      stoppedAtReview: true,
      reason: message,
    };
    await (input.deps?.saveReport ?? saveReportToDb)(sql, result);
    return result;
  }

  const result: PrepareResult = {
    status: "prepared",
    applicationId: target.applicationId,
    jobId: target.jobId,
    title: target.title,
    company: target.company,
    formUrl: report.url,
    resolvedFrom,
    summary: report.summary,
    filled: report.filled,
    skipped: report.skipped,
    unknown: report.unknown,
    submitControls: report.submitControls,
    screenshotPath: report.screenshotPath ?? null,
    stoppedAtReview: true,
    reason: null,
  };

  // Bookkeeping for the bank: which stored answers actually answered a field.
  // A failure here must not fail a prepared form, so it is swallowed.
  if (!input.dryRun && report.bankUsed.length > 0) {
    try {
      await touchAnswerBank(sql, input.userId, report.bankUsed);
    } catch {
      // The form is already filled and the report is about to be stored.
    }
  }

  await (input.deps?.saveReport ?? saveReportToDb)(sql, result);
  return result;
}

/** Stores the report and notes the preparation on the application row. */
async function saveReportToDb(sql: Sql, result: PrepareResult): Promise<void> {
  if (!result.applicationId || !result.formUrl) return;
  await saveApplyPreparation(sql, {
    applicationId: result.applicationId,
    formUrl: result.formUrl,
    status: result.status,
    report: { ...result },
    screenshotPath: result.screenshotPath,
  });
  await updateApplication(sql, result.applicationId, {
    notes:
      `Form prepared on ${new Date().toISOString()}: ${result.summary}. ` +
      "Nothing was submitted — review it and submit yourself.",
  });
}
