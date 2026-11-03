/**
 * Application layer — use cases orchestrating domain logic.
 * Each use case is a pure function taking dependencies as parameters.
 */
import type { Sql } from "@jh/db";
import type { MasterCv, Violation } from "@jh/core";
import { match } from "ts-pattern";
import {
  runIngest,
  tailorForJob,
  tailorMany,
} from "@jh/pipeline";
import {
  ensureMatchForJob,
  matchingInsights,
  scoreMatchForJob,
  searchJobsPage,
  setMatchFeedback,
  shortlistPageForCv,
} from "@jh/matching";
import {
  renderPdf,
  renderDocx,
  renderTxt,
} from "@jh/renderer";
import { llmConfigForProvider, llmUseAllowed } from "@jh/llm";
import {
  createApplication,
  getApplication,
  getApplicationByJob,
  listApplicationsPage,
  getStaleApplications,
  addOutcomeEvent,
  updateApplication,
  countApplicationsByStatus,
  applyAnswersPatch,
  parseAnswers,
  type AnswersPatch,
  type ApplicationAnswers,
  type ApplicationCursor,
} from "@jh/tracking";
import {
  findJobForTailoring,
  ensureDefaultUser,
  decodePiiPayload,
  deleteUserData,
  exportUserData,
  getUserSettings,
  currentMasterCv,
  factsForMasterCv,
  RETENTION_POLICY,
  saveMasterCv,
  sourceHealth,
  listMasterCvVersions,
  activateMasterCv,
  saveCvVariantRender,
} from "@jh/db";
import {
  applyCvEdit,
  extractDocument,
  extractFacts,
  parseCv,
  type CvEditPatch,
  type SourceKind as CvSourceKind,
} from "@jh/cv";
import type {
  SearchJobsInput,
  ShortlistJobsInput,
  SearchJobsOutput,
  JobSearchPageOutput,
  TailorJobInput,
  TailorJobOutput,
  BulkTailorInput,
  BulkTailorOutput,
  RenderVariantInput,
  RenderVariantOutput,
  RenderFileOutput,
  CvVariantOutput,
  CreateApplicationInput,
  ApplicationOutput,
  BulkApplyInput,
  BulkApplyOutput,
  PrepareApplicationInput,
  PrepareApplicationOutput,
  ApplyReviewOutput,
  SubmitApplicationInput,
  SubmitApplicationOutput,
  ApplySubmissionOutput,
  OutcomeInput,
  IngestJobsInput,
  IngestJobsOutput,
  SourceHealthOutput,
  DashboardStatsOutput,
  MasterCvSummaryOutput,
  CvUploadOutput,
  MasterCvDetailOutput,
  MasterCvVersionOutput,
  MatchingInsightsInput,
  MatchingInsightsOutput,
  RetentionRuleOutput,
  UserDataExportOutput,
  DeleteUserDataOutput,
} from "../domain/types";

/** Search jobs via FTS, one keyset page at a time. */
export async function searchJobsUseCase(
  sql: Sql,
  input: SearchJobsInput
): Promise<JobSearchPageOutput> {
  const page = await searchJobsPage(sql, input);
  return { items: page.items, nextCursor: page.nextCursor };
}

/** Save/dismiss match feedback for a job. */
export async function setMatchFeedbackUseCase(
  sql: Sql,
  userId: string,
  jobId: string,
  feedback: "dismissed" | "saved"
) {
  return setMatchFeedback(sql, userId, jobId, feedback);
}

/** Shortlist jobs with coverage against user's master CV */
export async function shortlistJobsUseCase(
  sql: Sql,
  userId: string,
  input: ShortlistJobsInput
): Promise<JobSearchPageOutput> {
  const page = await shortlistPageForCv(sql, userId, {
    query: input.query,
    limit: input.limit,
    seniority: input.seniority,
    remote: input.remote,
    location: input.location,
    blockedDomains: input.blockedDomains,
    candidateLimit: input.candidateLimit,
    cursor: input.cursor,
  });
  const items = page.items.map((r) => ({
    jobId: r.jobId,
    title: r.title,
    company: r.company,
    location: r.location,
    seniority: r.seniority,
    remote: r.remote,
    description: r.description,
    rank: r.rank,
    similarity: r.similarity,
    source: r.source,
    url: r.url,
    coverage: r.coverage,
    match: r.match,
  }));
  return { items, nextCursor: page.nextCursor };
}

/** Tailor CV for a specific job */
export async function tailorJobUseCase(
  sql: Sql,
  userId: string,
  input: TailorJobInput
): Promise<TailorJobOutput> {
  // The LLM provider/model come from the user settings; the API key stays in env.
  // Sending CV content to a third party needs an explicit opt-in (NFR-5).
  const settings = await getUserSettings(sql, userId);
  const allowLlm = llmUseAllowed(settings.llmEnabled);
  const result = await tailorForJob(sql, {
    userId,
    jobRef: input.jobId,
    deterministicOnly: input.deterministicOnly || !allowLlm,
    maxBulletsPerRole: input.maxBulletsPerRole,
    deps: {
      sql,
      config: llmConfigForProvider(settings.llm.provider, settings.llm.model),
    },
  });

  if (!allowLlm && !input.deterministicOnly) {
    console.warn(
      "[tailor] The LLM was not used: no opt-in for sending CV content to the provider.",
    );
  }
  if (result.fallbackReason && result.fallbackReason !== "deterministicOnly") {
    // The LLM path failed silently otherwise: log it so the reason is visible in the server logs.
    console.warn(`[tailor] LLM output not used (${result.fallbackReason}); deterministic path applied.`);
  }

  const scored = await scoreMatchForJob(sql, userId, result.job.id);

  return {
    job: {
      id: result.job.id,
      title: result.job.title,
      company: result.job.company,
      sources: result.job.sources,
    },
    masterCvVersion: result.masterCvVersion,
    coverage: {
      score: result.coverage.score,
      mustHaveScore: result.coverage.mustHaveScore,
      items: result.coverage.items,
    },
    match: scored.match,
    violations: result.violations.map((v) => ({
      kind: v.kind,
      detail: v.detail,
      blocking: v.blocking,
    })),
    variantId: result.variantId,
    llmUsed: result.llmUsed,
    fallbackReason: result.fallbackReason,
  };
}

/**
 * Tailor the CV for many postings in one call.
 *
 * The LLM opt-in is enforced here, exactly like for a single posting: without
 * it the deterministic path runs and no CV content leaves the machine.
 */
export async function bulkTailorJobsUseCase(
  sql: Sql,
  userId: string,
  input: BulkTailorInput,
): Promise<BulkTailorOutput> {
  const settings = await getUserSettings(sql, userId);
  const allowLlm = llmUseAllowed(settings.llmEnabled);
  const result = await tailorMany(sql, {
    userId,
    jobIds: input.jobIds,
    top: input.top,
    query: input.query,
    limit: input.limit,
    deterministicOnly: input.deterministicOnly || !allowLlm,
    maxBulletsPerRole: input.maxBulletsPerRole,
    force: input.force,
    deps: {
      sql,
      config: llmConfigForProvider(settings.llm.provider, settings.llm.model),
    },
  });

  return {
    requested: result.requested,
    attempted: result.attempted,
    dropped: result.dropped,
    succeeded: result.succeeded,
    skipped: result.skipped,
    failed: result.failed,
    items: result.items.map((item) => ({
      jobId: item.jobId,
      title: item.title,
      company: item.company,
      status: item.status,
      variantId: item.variantId,
      coverageScore: item.coverageScore,
      matchScore: item.matchScore,
      violations: item.violations,
      reason: item.reason,
    })),
  };
}

/** Raised when a render asks for a cv_variant that does not exist. */
export class CvVariantNotFoundError extends Error {
  override name = "CvVariantNotFoundError";
  constructor(readonly variantId: string) {
    super(`cv_variant not found: ${variantId}`);
  }
}

async function loadVariantCv(sql: Sql, variantId: string): Promise<MasterCv> {
  const rows = await sql`
    SELECT cv.id, cv.data
    FROM cv_variant cv
    WHERE cv.id = ${variantId}
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) throw new CvVariantNotFoundError(variantId);
  return (await decodePiiPayload(row.data)) as MasterCv;
}

/** The output formats a cv_variant can be rendered into. */
type RenderFormat = "pdf" | "docx" | "txt";

async function renderVariantBytes(
  cv: MasterCv,
  format: RenderFormat
): Promise<{ bytes: Uint8Array; violations: string[] }> {
  const { renderPdfAndLint, renderDocxAndLint, renderTxt, lintCv } = await import(
    "@jh/renderer"
  );
  // The format is a closed set, so the match can be exhaustive: adding a
  // fourth format later fails the typecheck instead of silently falling
  // through to a runtime error.
  return match(format)
    .with("txt", async () => {
      const text = renderTxt(cv);
      const violations: string[] = [];
      lintCv(text, violations);
      return { bytes: new TextEncoder().encode(text), violations };
    })
    .with("docx", async () => {
      const { docx, violations } = await renderDocxAndLint(cv);
      return { bytes: docx, violations };
    })
    .with("pdf", async () => {
      const { pdf, violations } = await renderPdfAndLint(cv);
      return { bytes: pdf, violations };
    })
    .exhaustive();
}

/** Render a cv_variant to PDF/DOCX/TXT */
export async function renderVariantUseCase(
  sql: Sql,
  input: RenderVariantInput
): Promise<RenderVariantOutput[]> {
  const cv = await loadVariantCv(sql, input.variantId);
  const formats: RenderFormat[] =
    input.format === "all" ? ["pdf", "docx", "txt"] : [input.format];
  const outputs: RenderVariantOutput[] = [];

  for (const fmt of formats) {
    const { bytes, violations } = await renderVariantBytes(cv, fmt);
    const filename = `./var/artifacts/${input.variantId}.${fmt}`;
    await Bun.write(filename, bytes);
    await saveCvVariantRender(sql, input.variantId, fmt, {
      format: fmt,
      path: filename,
      size: bytes.length,
      createdAt: new Date().toISOString(),
      violations,
    });
    outputs.push({ format: fmt, path: filename, size: bytes.length, violations });
  }

  return outputs;
}

/** Render a cv_variant in-memory for direct browser download. */
export async function renderVariantFileUseCase(
  sql: Sql,
  input: { variantId: string; format: "pdf" | "docx" | "txt" }
): Promise<RenderFileOutput> {
  const cv = await loadVariantCv(sql, input.variantId);
  const { bytes, violations } = await renderVariantBytes(cv, input.format);
  await saveCvVariantRender(sql, input.variantId, input.format, {
    format: input.format,
    path: null,
    size: bytes.length,
    createdAt: new Date().toISOString(),
    violations,
  });
  const slug = (cv.contact?.name || "cv")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const contentType = match(input.format)
    .with("pdf", () => "application/pdf")
    .with("docx", () =>
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
    .with("txt", () => "text/plain; charset=utf-8")
    .exhaustive();
  return {
    bytes,
    filename: `${slug || "cv"}-${input.variantId.slice(0, 8)}.${input.format}`,
    contentType,
  };
}

/**
 * One tailored CV, read back (JH-056).
 *
 * `renderVariantFileUseCase` turns the row into a file and throws the content
 * away, so nobody could read what the tailor actually wrote before sending it.
 * This returns the row itself: the CV, the diff against the master CV, and the
 * verifier's verdict.
 */
export async function getCvVariantUseCase(
  sql: Sql,
  variantId: string,
): Promise<CvVariantOutput> {
  const rows = await sql`
    SELECT v.id, v.job_id, v.template, v.data, v.fact_map, v.diff_summary,
           v.violation_log, v.created_at,
           j.title AS job_title, c.name AS job_company
    FROM cv_variant v
    LEFT JOIN job j ON j.id = v.job_id
    LEFT JOIN company c ON c.id = j.company_id
    WHERE v.id = ${variantId}
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) throw new CvVariantNotFoundError(variantId);

  const factMap = (row.fact_map ?? {}) as Record<string, string>;
  return {
    id: row.id as string,
    jobId: (row.job_id as string | null) ?? null,
    jobTitle: (row.job_title as string | null) ?? null,
    jobCompany: (row.job_company as string | null) ?? null,
    template: row.template as string,
    createdAt: (row.created_at as Date).toISOString(),
    cv: (await decodePiiPayload(row.data)) as MasterCv,
    diffSummary: readDiffSummary(row.diff_summary),
    violations: Array.isArray(row.violation_log)
      ? (row.violation_log as Violation[])
      : [],
    facts: Object.keys(factMap).length,
  };
}

/**
 * The stored diff, with every field present.
 *
 * The column is `jsonb` with a `{}` default, and a row written before the
 * tailor recorded a diff is not a broken row — it is a row with nothing to
 * report. The viewer should not have to guess which.
 */
function readDiffSummary(raw: unknown): CvVariantOutput["diffSummary"] {
  const value = (raw ?? {}) as Partial<CvVariantOutput["diffSummary"]>;
  return {
    added: Array.isArray(value.added) ? value.added : [],
    removed: Array.isArray(value.removed) ? value.removed : [],
    reordered: value.reordered === true,
  };
}
/** Create application record */
export async function createApplicationUseCase(
  sql: Sql,
  userId: string,
  input: CreateApplicationInput
): Promise<ApplicationOutput> {
  // Matching is optional: an application can still be recorded without a master CV.
  let matchId: string | undefined;
  try {
    const match = await ensureMatchForJob(sql, userId, input.jobId);
    matchId = match.matchId;
  } catch {
    matchId = undefined;
  }

  const created = await createApplication(sql, {
    jobId: input.jobId,
    cvVariantId: input.variantId,
    channel: input.channel,
    matchId,
  });
  const app = (await getApplication(sql, created.applicationId)) ?? created;

  if (matchId) {
    try {
      await setMatchFeedback(sql, userId, input.jobId, "applied");
    } catch {
      // Match status must not cause application recording to fail.
    }
  }
  return {
    applicationId: app.applicationId,
    jobId: app.jobId,
    jobTitle: app.jobTitle ?? null,
    jobCompany: app.jobCompany ?? null,
    jobUrl: app.jobUrl ?? null,
    status: app.status,
    appliedAt: app.appliedAt,
    channel: app.channel,
    cvVariantId: app.cvVariantId,
    updatedAt: app.updatedAt,
  };
}

/** Get application by job ID */
export async function getApplicationUseCase(
  sql: Sql,
  jobId: string
): Promise<ApplicationOutput | null> {
  const app = await getApplicationByJob(sql, jobId);
  if (!app) return null;
  return {
    applicationId: app.applicationId,
    jobId: app.jobId,
    jobTitle: app.jobTitle ?? null,
    jobCompany: app.jobCompany ?? null,
    jobUrl: app.jobUrl ?? null,
    status: app.status,
    appliedAt: app.appliedAt,
    channel: app.channel,
    cvVariantId: app.cvVariantId,
    updatedAt: app.updatedAt,
  };
}

/** One page of applications plus the cursor for the next one. */
export interface ApplicationListPage {
  items: ApplicationOutput[];
  nextCursor: string | null;
}

export async function listApplicationsUseCase(
  sql: Sql,
  userId: string,
  options: {
    status?: string[];
    search?: string;
    limit?: number;
    cursor?: ApplicationCursor;
  } = {}
): Promise<ApplicationListPage> {
  const page = await listApplicationsPage(sql, {
    status: options.status,
    userId,
    search: options.search,
    limit: options.limit,
    cursor: options.cursor,
  });
  return {
    items: page.items.map((a) => ({
      applicationId: a.applicationId,
      jobId: a.jobId,
      jobTitle: a.jobTitle ?? null,
      jobCompany: a.jobCompany ?? null,
      jobUrl: a.jobUrl ?? null,
      status: a.status,
      appliedAt: a.appliedAt,
      channel: a.channel,
      cvVariantId: a.cvVariantId,
      updatedAt: a.updatedAt,
    })),
    nextCursor: page.nextCursor,
  };
}

/**
 * Record an application for many postings in one call (JH-052).
 *
 * Nothing is filled and nothing is submitted: this only writes the
 * application rows, so the user can prepare the forms afterwards.
 */
export async function bulkApplyUseCase(
  sql: Sql,
  userId: string,
  input: BulkApplyInput
): Promise<BulkApplyOutput> {
  const { applyMany } = await import("@jh/apply");
  const result = await applyMany(sql, {
    userId,
    jobIds: input.jobIds,
    top: input.top,
    query: input.query,
    limit: input.limit,
    channel: input.channel,
  });

  return {
    requested: result.requested,
    attempted: result.attempted,
    dropped: result.dropped,
    created: result.created,
    existing: result.existing,
    failed: result.failed,
    warnings: result.warnings,
    items: result.items.map((item) => ({
      jobId: item.jobId,
      applicationId: item.applicationId,
      title: item.title,
      company: item.company,
      jobUrl: item.jobUrl,
      status: item.status,
      cvVariantId: item.cvVariantId,
      matchScore: item.matchScore,
      reason: item.reason,
    })),
  };
}

/**
 * Fill the ATS form of an application and stop at the review page (JH-052).
 *
 * The form is never submitted: the user reviews it and presses submit.
 */
export async function prepareApplicationUseCase(
  sql: Sql,
  userId: string,
  input: PrepareApplicationInput
): Promise<PrepareApplicationOutput> {
  const { prepareApplication } = await import("@jh/apply");
  const result = await prepareApplication(sql, {
    userId,
    jobId: input.jobId,
    applicationId: input.applicationId,
    dryRun: input.dryRun,
  });

  return {
    status: result.status,
    applicationId: result.applicationId,
    jobId: result.jobId,
    title: result.title,
    company: result.company,
    formUrl: result.formUrl,
    summary: result.summary,
    filled: result.filled,
    skipped: result.skipped,
    unknown: result.unknown,
    submitControls: result.submitControls,
    screenshotPath: result.screenshotPath,
    hasScreenshot: Boolean(result.screenshotPath),
    stoppedAtReview: true,
    reason: trimReason(result.reason),
  };
}


/**
 * Send one application (JH-086).
 *
 * This is the only use case that ends with a form actually being sent, and it
 * says so in its name. The guards live in `@jh/apply`; the route adds the
 * consent check so a missing flag is a 400, not a silent no-op.
 */
export async function submitApplicationUseCase(
  sql: Sql,
  userId: string,
  input: SubmitApplicationInput
): Promise<SubmitApplicationOutput> {
  const { submitApplication } = await import("@jh/apply");
  const result = await submitApplication(sql, {
    userId,
    jobId: input.jobId,
    applicationId: input.applicationId,
    confirm: input.confirm,
    dryRun: input.dryRun,
    confirmationTimeoutMs: input.confirmationTimeoutMs,
  });

  return {
    status: result.status,
    applicationId: result.applicationId,
    jobId: result.jobId,
    title: result.title,
    company: result.company,
    formUrl: result.formUrl,
    submitted: result.submitted,
    confirmationText: result.confirmationText,
    hasConfirmation: Boolean(result.confirmationPath),
    requiredMissing: result.requiredMissing,
    blockers: result.blockers,
    filled: result.filled,
    uploaded: result.uploaded,
    reason: trimReason(result.reason),
    dryRun: result.dryRun,
  };
}

/** The receipt of a submit attempt, for the review page. */
export async function getApplySubmissionUseCase(
  sql: Sql,
  applicationId: string
): Promise<ApplySubmissionOutput | null> {
  const { getApplySubmission } = await import("@jh/db");
  const record = await getApplySubmission(sql, applicationId);
  if (!record) return null;
  return {
    applicationId: record.applicationId,
    submittedAt: record.submittedAt,
    submission: record.submission,
    hasConfirmation: Boolean(record.confirmationPath),
  };
}

/** The answers one application is filled from: global defaults, overridden per application. */
export interface ApplicationAnswersOutput {
  answers: ApplicationAnswers;
  /** True when this application carries its own answers instead of only the global ones. */
  overridden: boolean;
}

/**
 * Reads the answers of one application.
 *
 * The effective value is the global answers with this application's own
 * answers on top (the same merge the autofill runner uses). `overridden` lets
 * the review page say whether the global settings still apply.
 */
export async function getApplicationAnswersUseCase(
  sql: Sql,
  userId: string,
  applicationId: string,
): Promise<ApplicationAnswersOutput | null> {
  const application = await getApplication(sql, applicationId);
  if (!application) return null;
  const { mergeAnswers } = await import("@jh/apply");
  const settings = await getUserSettings(sql, userId);
  const own = (application.answers ?? {}) as Record<string, unknown>;
  return {
    answers: mergeAnswers(settings.answers, own),
    overridden: Object.keys(own).length > 0,
  };
}

/**
 * Saves answers for one application only.
 *
 * The patch is merged over the answers this application already has, then
 * stored on the application row: the global answers stay untouched, and a
 * later edit to Settings no longer moves this application's form.
 */
export async function saveApplicationAnswersUseCase(
  sql: Sql,
  userId: string,
  applicationId: string,
  patch: AnswersPatch,
): Promise<ApplicationAnswersOutput | null> {
  const application = await getApplication(sql, applicationId);
  if (!application) return null;
  const { mergeAnswers } = await import("@jh/apply");
  const own = applyAnswersPatch(parseAnswers(application.answers), patch);
  await updateApplication(sql, applicationId, {
    answers: own as unknown as Record<string, unknown>,
  });
  const settings = await getUserSettings(sql, userId);
  return {
    answers: mergeAnswers(settings.answers, own),
    overridden: true,
  };
}

/**
 * Keeps the reason readable in the UI: a browser launch failure carries a
 * whole Playwright log, which is noise in a toast.
 */
function trimReason(reason: string | null): string | null {
  if (!reason) return null;
  const firstLine = reason.split("\n")[0] ?? reason;
  return firstLine.length > 300 ? `${firstLine.slice(0, 300)}…` : firstLine;
}

/** The stored preparation of one application, for the review page. */
export async function getApplyReviewUseCase(
  sql: Sql,
  applicationId: string
): Promise<ApplyReviewOutput | null> {
  const { getApplyPreparation } = await import("@jh/db");
  const preparation = await getApplyPreparation(sql, applicationId);
  if (!preparation) return null;

  // The stored report keeps the full error (a browser launch failure carries
  // a Playwright log); the UI only needs the first line of it.
  const report = { ...preparation.report };
  if (typeof report.reason === "string") {
    report.reason = trimReason(report.reason);
  }

  return {
    applicationId: preparation.applicationId,
    preparedAt: preparation.preparedAt,
    formUrl: preparation.formUrl,
    status: preparation.status,
    report,
    hasScreenshot: Boolean(preparation.screenshotPath),
  };
}

/** Get stale applications needing follow-up */
export async function getStaleApplicationsUseCase(
  sql: Sql,
  days = 7
): Promise<ApplicationOutput[]> {
  const apps = await getStaleApplications(sql, days);
  return apps.map((a) => ({
    applicationId: a.applicationId,
    jobId: a.jobId,
    jobTitle: a.jobTitle ?? null,
    jobCompany: a.jobCompany ?? null,
    jobUrl: a.jobUrl ?? null,
    status: a.status,
    appliedAt: a.appliedAt,
    channel: a.channel,
    cvVariantId: a.cvVariantId,
    updatedAt: a.updatedAt,
  }));
}

/** Record outcome event */
export async function recordOutcomeUseCase(
  sql: Sql,
  input: OutcomeInput
): Promise<{ id: string; kind: string; at: string }> {
  const event = await addOutcomeEvent(sql, input);
  if (input.kind !== "ghosted") {
    await updateApplication(sql, input.applicationId, { status: input.kind });
  }
  return { id: event.id, kind: event.kind, at: event.at };
}

/** Ingest jobs from all connectors */
export async function ingestJobsUseCase(
  sql: Sql,
  input: IngestJobsInput
): Promise<IngestJobsOutput> {
  const { registryFromEnv } = await import("@jh/connectors");
  const connectors = registryFromEnv();
  const report = await runIngest(sql, connectors, {
    query: { keywords: input.keywords, location: input.location, limit: input.limit },
    concurrency: input.concurrency ?? 3,
    dryRun: input.dryRun ?? false,
  });
  return {
    records: report.totals.records,
    inserted: report.totals.inserted,
    updated: report.totals.updated,
    degraded: report.totals.degraded,
    sources: report.summaries.map((s) => ({
      source: s.source,
      status: s.status,
      records: s.records,
      durationMs: s.durationMs,
    })),
  };
}

/** Get source health */
export async function getSourceHealthUseCase(
  sql: Sql
): Promise<SourceHealthOutput[]> {
  return sourceHealth(sql);
}

/** Get application counts by status */
export async function getApplicationStatsUseCase(
  sql: Sql
): Promise<Record<string, number>> {
  return countApplicationsByStatus(sql);
}

/** Aggregated numbers for the dashboard. */
export async function getDashboardStatsUseCase(sql: Sql): Promise<DashboardStatsOutput> {
  const [jobRows, health, applications, variantRows] = await Promise.all([
    sql`SELECT count(*)::int AS n FROM job WHERE is_active`,
    sourceHealth(sql),
    getApplicationStatsUseCase(sql),
    sql`SELECT count(*)::int AS n FROM cv_variant`,
  ]);

  const healthy = health.filter((h) => h.lastStatus === "ok").length;

  return {
    jobs: Number(jobRows[0]?.n ?? 0),
    applications,
    sources: {
      total: health.length,
      healthy,
      unhealthy: health.length - healthy,
    },
    variants: Number(variantRows[0]?.n ?? 0),
  };
}
/** Raised when an uploaded CV cannot be parsed into a usable master CV. */
export class CvParseError extends Error {
  override name = "CvParseError";
  constructor(
    message: string,
    readonly warnings: string[] = []
  ) {
    super(message);
  }
}

/** Get the current master CV summary (null when the user has not uploaded one). */
export async function getMasterCvSummaryUseCase(
  sql: Sql,
  userId: string
): Promise<MasterCvSummaryOutput | null> {
  const master = await currentMasterCv(sql, userId);
  if (!master) return null;
  const facts = await factsForMasterCv(sql, master.id);
  return {
    id: master.id,
    version: master.version,
    sourceKind: master.sourceKind,
    name: master.data.contact?.name ?? "",
    email: master.data.contact?.email ?? null,
    experience: master.data.experience?.length ?? 0,
    skills: master.data.skills?.length ?? 0,
    facts: facts.length,
  };
}

export class MasterCvEditError extends Error {
  override name = "MasterCvEditError";
}

/** Full current master CV including structured data. */
export async function getMasterCvDetailUseCase(
  sql: Sql,
  userId: string
): Promise<MasterCvDetailOutput | null> {
  const master = await currentMasterCv(sql, userId);
  if (!master) return null;
  const facts = await factsForMasterCv(sql, master.id);
  return {
    id: master.id,
    version: master.version,
    sourceKind: master.sourceKind,
    sourcePath: master.sourcePath,
    createdAt: master.createdAt,
    data: master.data as MasterCv,
    name: master.data.contact?.name ?? "",
    email: master.data.contact?.email ?? null,
    experience: master.data.experience?.length ?? 0,
    skills: master.data.skills?.length ?? 0,
    facts: facts.length,
  };
}

export async function listMasterCvVersionsUseCase(
  sql: Sql,
  userId: string
): Promise<MasterCvVersionOutput[]> {
  return listMasterCvVersions(sql, userId);
}

/**
 * Edit the current master CV and store the result as a new version.
 * Facts are recomputed so the anti-fabrication verifier sees the latest data.
 */
export async function editMasterCvUseCase(
  sql: Sql,
  userId: string,
  patch: CvEditPatch
): Promise<MasterCvDetailOutput> {
  const master = await currentMasterCv(sql, userId);
  if (!master) {
    throw new MasterCvEditError("No master CV yet. Upload a CV first.");
  }

  const updated = applyCvEdit(master.data as MasterCv, patch);
  const facts = extractFacts(updated, master.sourceKind as CvSourceKind);
  const saved = await saveMasterCv(sql, userId, updated, master.sourceKind, {
    sourcePath: "manual-edit",
    facts: facts.map((fact) => ({
      kind: fact.kind,
      text: fact.text,
      entities: fact.entities,
      numbers: fact.numbers,
      provenance: fact.provenance as unknown as Record<string, unknown>,
    })),
  });

  return {
    id: saved.id,
    version: saved.version,
    sourceKind: master.sourceKind,
    sourcePath: "manual-edit",
    createdAt: new Date().toISOString(),
    data: updated,
    name: updated.contact.name,
    email: updated.contact.email ?? null,
    experience: updated.experience.length,
    skills: updated.skills.length,
    facts: saved.factsCount,
  };
}

export async function activateMasterCvUseCase(
  sql: Sql,
  userId: string,
  masterCvId: string
): Promise<{ id: string; version: number } | null> {
  return activateMasterCv(sql, userId, masterCvId);
}

/** Parse an uploaded PDF/DOCX/JSON/TXT CV and store it as the current master CV. */
export async function parseCvUploadUseCase(
  sql: Sql,
  userId: string,
  input: { bytes: Uint8Array; filename: string }
): Promise<CvUploadOutput> {
  let doc: Awaited<ReturnType<typeof extractDocument>>;
  try {
    doc = await extractDocument(input.bytes, input.filename);
  } catch (err) {
    throw new CvParseError(
      err instanceof Error ? err.message : "Failed to read CV file"
    );
  }

  const parsed = parseCv(doc.text, doc.kind);
  if (!parsed.parseable) {
    throw new CvParseError(
      "CV could not be parsed into a master CV. Try a PDF/DOCX with selectable text.",
      parsed.warnings
    );
  }

  const saved = await saveMasterCv(sql, userId, parsed.masterCv, doc.kind, {
    sourcePath: input.filename,
    facts: parsed.facts.map((fact) => ({
      kind: fact.kind,
      text: fact.text,
      entities: fact.entities,
      numbers: fact.numbers,
      provenance: fact.provenance as unknown as Record<string, unknown>,
    })),
  });

  return {
    id: saved.id,
    version: saved.version,
    sourceKind: doc.kind,
    name: parsed.masterCv.contact.name,
    email: parsed.masterCv.contact.email ?? null,
    experience: parsed.masterCv.experience.length,
    skills: parsed.masterCv.skills.length,
    facts: saved.factsCount,
    warnings: parsed.warnings,
  };
}

/**
 * Matching insights: what the applications say about the matching.
 *
 * The numbers come from the applications and their outcome events. The
 * suggested weights are advisory — nothing here changes the scoring.
 */
export async function matchingInsightsUseCase(
  sql: Sql,
  userId: string,
  input: MatchingInsightsInput = {},
): Promise<MatchingInsightsOutput> {
  const insights = await matchingInsights(sql, {
    userId,
    since: input.since,
    minSamples: input.minSamples,
    topBuckets: input.topBuckets,
  });
  return {
    generatedAt: insights.generatedAt,
    since: insights.since,
    totals: insights.totals,
    bySkill: insights.bySkill,
    bySeniority: insights.bySeniority,
    byLocation: insights.byLocation,
    byScoreBand: insights.byScoreBand,
    byChannel: insights.byChannel,
    weights: insights.weights,
    notes: insights.notes,
  };
}

/**
 * The data retention policy (JH-048).
 *
 * The policy is a constant, so it needs no database. It is returned as it is
 * so the documentation, the web page and the purge command all read the same
 * list.
 */
export function retentionPolicyUseCase(): RetentionRuleOutput[] {
  return RETENTION_POLICY.map((rule) => ({
    table: rule.table,
    purpose: rule.purpose,
    ttlDays: rule.ttlDays,
    reason: rule.reason,
    personal: rule.personal,
    purgeable: rule.purgeable,
  }));
}

/**
 * Everything the database holds about the user (JH-048).
 *
 * The export is the data itself, so it is passed through unchanged: the
 * payload *is* the contract.
 */
export async function exportUserDataUseCase(
  sql: Sql,
  userId: string
): Promise<UserDataExportOutput> {
  return exportUserData(sql, userId);
}

/** Remove the personal data of the user (JH-048). */
export async function deleteUserDataUseCase(
  sql: Sql,
  userId: string,
  options: { account?: boolean } = {}
): Promise<DeleteUserDataOutput> {
  const result = await deleteUserData(sql, userId, options);
  return {
    tables: result.tables,
    accountDeleted: result.accountDeleted,
  };
}
