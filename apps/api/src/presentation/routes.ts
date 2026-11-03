/**
 * Presentation layer — HTTP routes with Zod validation.
 */
import { resolve } from "node:path";
import { Hono } from "hono";
import type { Context } from "hono";
import { getConnInfo } from "hono/bun";
import { cors } from "hono/cors";
import { z } from "zod";
import client, { Registry, collectDefaultMetrics, Counter, Gauge, Histogram } from "prom-client";
import { getSql } from "../infrastructure/db";
import {
  searchJobsUseCase,
  shortlistJobsUseCase,
  setMatchFeedbackUseCase,
  tailorJobUseCase,
  bulkTailorJobsUseCase,
  renderVariantUseCase,
  renderVariantFileUseCase,
  getCvVariantUseCase,
  createApplicationUseCase,
  bulkApplyUseCase,
  prepareApplicationUseCase,
  submitApplicationUseCase,
  getApplySubmissionUseCase,
  getApplyReviewUseCase,
  getApplicationAnswersUseCase,
  saveApplicationAnswersUseCase,
  matchingInsightsUseCase,
  retentionPolicyUseCase,
  exportUserDataUseCase,
  deleteUserDataUseCase,
  getApplicationUseCase,
  listApplicationsUseCase,
  getStaleApplicationsUseCase,
  recordOutcomeUseCase,
  ingestJobsUseCase,
  getSourceHealthUseCase,
  getApplicationStatsUseCase,
  getDashboardStatsUseCase,
  getMasterCvSummaryUseCase,
  getMasterCvDetailUseCase,
  listMasterCvVersionsUseCase,
  editMasterCvUseCase,
  activateMasterCvUseCase,
  parseCvUploadUseCase,
} from "../application/use-cases";
import {
  deleteAnswerBankEntry,
  ensureDefaultUser,
  getUserSettings,
  listAnswerBank,
  saveAnswerBankEntry,
  saveUserSettings,
  sourceHealth,
} from "@jh/db";
import {
  applyAnswersPatch,
  parseAnswers,
  parseAnswersPatch,
  decodeApplicationCursor,
} from "@jh/tracking";
import { decodeSearchCursor, decodeShortlistCursor } from "@jh/matching";
import { apiErrorBody, describeApiError } from "./errors";
import { enqueue, queueEnabled, queueStats, queueStatsDetailed, redisConfigured } from "@jh/queue";
import { llmCacheStats } from "@jh/llm";
import { evaluateAlerts } from "@jh/monitoring";
import {
  clearSessionCookieHeader,
  readCookie,
  SESSION_COOKIE_NAME,
  sessionCookieHeader,
  verifySessionCookie,
} from "./session.ts";
import {
  createRateLimiter,
  extractApiToken,
  isLoopbackAddress,
  isPiiReadPath,
  parseCorsOrigins,
  positiveInt,
  rateLimitKey,
  resolveCorsOrigin,
  sanitizeUploadFilename,
  tokenMatches,
} from "./security";

// Validation schemas
export const searchSchema = z.object({
  query: z.string().trim().optional().default(""),
  limit: z.coerce.number().int().positive().max(100).optional(),
  seniority: z.string().optional().transform((s) => s?.split(",").map((x) => x.trim())),
  remote: z.coerce.boolean().optional(),
  location: z.string().optional(),
  // Opaque keyset position, returned as nextCursor by the previous page.
  cursor: z.string().min(1).max(512).optional(),
});

/** The shortlist ranks by match score, so it can score a wider candidate pool. */
export const shortlistSchema = searchSchema.extend({
  candidates: z.coerce.number().int().positive().max(300).optional(),
});

/** The insights read the tracking data; the filters stay optional. */
const insightsSchema = z.object({
  since: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}/, "since must be a date (YYYY-MM-DD)")
    .optional(),
  minSamples: z.coerce.number().int().positive().max(1000).optional(),
  topBuckets: z.coerce.number().int().positive().max(100).optional(),
});

const tailorSchema = z.object({
  jobId: z.string().uuid(),
  deterministicOnly: z.coerce.boolean().optional(),
  maxBulletsPerRole: z.coerce.number().int().positive().optional(),
});

/** Auto-submit (JH-086). Consent is a field, never a default. */
const submitSchema = z.object({
  applicationId: z.string().uuid().optional(),
  jobId: z.string().uuid().optional(),
  confirm: z.boolean(),
  /** Fill and report only. Allowed without consent, because nothing is sent. */
  dryRun: z.boolean().optional(),
  confirmationTimeoutMs: z.coerce.number().int().positive().max(60_000).optional(),
});

/** Bulk tailoring: an explicit list of postings, or the top of the shortlist. */
const bulkTailorSchema = z.object({
  jobIds: z.array(z.string().uuid()).max(200).optional(),
  top: z.coerce.number().int().positive().max(100).optional(),
  query: z.string().trim().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
  deterministicOnly: z.coerce.boolean().optional(),
  maxBulletsPerRole: z.coerce.number().int().positive().optional(),
  force: z.coerce.boolean().optional(),
});

const renderSchema = z.object({
  variantId: z.string().uuid(),
  format: z.enum(["pdf", "docx", "txt", "all"]).default("all"),
});

const cvContactSchema = z
  .object({
    name: z.string().trim().min(1).optional(),
    email: z.union([z.string().trim().email(), z.literal("")]).optional(),
    phone: z.string().trim().optional(),
    location: z.string().trim().optional(),
    links: z.array(z.string().trim()).optional(),
  })
  .strict();

const cvExperienceSchema = z
  .object({
    company: z.string().trim().min(1),
    title: z.string().trim().min(1),
    location: z.string().optional(),
    start: z.string().optional(),
    end: z.string().nullable().optional(),
    bullets: z.array(z.string()),
  })
  .strict();

const cvEducationSchema = z
  .object({
    institution: z.string().trim().min(1),
    degree: z.string().optional(),
    field: z.string().optional(),
    start: z.string().optional(),
    end: z.string().optional(),
  })
  .strict();

const cvProjectSchema = z
  .object({
    name: z.string().trim().min(1),
    description: z.string(),
    links: z.array(z.string()),
  })
  .strict();

const cvCertificationSchema = z
  .object({
    name: z.string().trim().min(1),
    issuer: z.string().optional(),
    date: z.string().optional(),
  })
  .strict();

export const cvPatchSchema = z
  .object({
    contact: cvContactSchema.optional(),
    summary: z.string().nullable().optional(),
    experience: z.array(cvExperienceSchema).optional(),
    education: z.array(cvEducationSchema).optional(),
    skills: z.array(z.string()).optional(),
    projects: z.array(cvProjectSchema).optional(),
    certifications: z.array(cvCertificationSchema).optional(),
  })
  .strict()
  .refine((patch) => Object.values(patch).some((value) => value !== undefined), {
    message: "At least one CV field must be provided",
  });

const applySchema = z.object({
  jobId: z.string().uuid(),
  variantId: z.string().uuid().optional(),
  channel: z.enum(["url", "email", "manual"]).optional(),
});

const bulkApplySchema = z.object({
  jobIds: z.array(z.string().uuid()).optional(),
  top: z.coerce.number().int().positive().max(100).optional(),
  query: z.string().trim().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
  channel: z.enum(["url", "email", "manual"]).optional(),
});

const prepareSchema = z.object({
  jobId: z.string().uuid().optional(),
  applicationId: z.string().uuid().optional(),
  dryRun: z.coerce.boolean().optional(),
});

export const outcomeSchema = z.object({
  // Optional: the primary ID comes from the path. The body still accepts an ID for compatibility.
  applicationId: z.string().uuid().optional(),
  kind: z.enum(["applied", "replied", "interview", "offer", "rejected", "ghosted"]),
  raw: z.record(z.unknown()).optional(),
});

const feedbackSchema = z.object({
  kind: z.enum(["dismissed", "saved"]),
});

const ingestSchema = z.object({
  keywords: z.array(z.string()).optional(),
  location: z.string().optional(),
  limit: z.coerce.number().int().positive().max(500).optional(),
  concurrency: z.coerce.number().int().positive().max(10).optional(),
  dryRun: z.coerce.boolean().optional(),
});

export const trackListSchema = z.object({
  status: z.string().optional().transform((s) => s?.split(",").map((x) => x.trim())),
  search: z.string().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
  // Opaque keyset position, returned as nextCursor by the previous page.
  cursor: z.string().min(1).max(512).optional(),
});

const followupSchema = z.object({
  days: z.coerce.number().int().positive().default(7),
});

const app = new Hono();

const allowedOrigins = parseCorsOrigins(process.env.CORS_ORIGINS);
const apiToken = () => process.env.API_TOKEN?.trim() ?? "";
const authDisabled = () => process.env.AUTH_DISABLED === "1";
if (allowedOrigins.length === 0 && !authDisabled()) {
  console.warn("[api] CORS_ORIGINS is empty: the web UI cannot authenticate cross-origin with credentials.");
}
const rateLimiter = createRateLimiter({
  max: positiveInt(process.env.RATE_LIMIT_MAX, 120),
  windowMs: positiveInt(process.env.RATE_LIMIT_WINDOW_MS, 60_000),
});
const mutationMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);

app.use(
  "*",
  cors({
    origin: (origin) => resolveCorsOrigin(origin, allowedOrigins),
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization", "X-API-Token"],
    // The session cookie is sent cross-origin when the UI runs on another host.
    credentials: true,
    exposeHeaders: [
      "X-RateLimit-Limit",
      "X-RateLimit-Remaining",
      "X-RateLimit-Reset",
      "Retry-After",
    ],
    maxAge: 600,
  })
);

app.use("/api/*", async (c, next) => {
  if (c.req.method === "OPTIONS") return next();

  const result = rateLimiter(rateLimitKey(c.req.raw.headers));
  c.header("X-RateLimit-Limit", String(result.limit));
  c.header("X-RateLimit-Remaining", String(result.remaining));
  c.header("X-RateLimit-Reset", String(Math.ceil(result.resetAt / 1000)));

  if (!result.allowed) {
    c.header("Retry-After", String(result.retryAfter));
    return c.json(
      apiErrorBody("RATE_LIMITED", "Too many requests. Try again later."),
      429,
    );
  }

  await next();
});

function isLocalRequest(c: Context): boolean {
  try {
    return isLoopbackAddress(getConnInfo(c).remote.address);
  } catch {
    return true;
  }
}

app.use("/api/*", async (c, next) => {
  const mutation = mutationMethods.has(c.req.method);
  const piiRead = c.req.method === "GET" && isPiiReadPath(c.req.path);
  if (!mutation && !piiRead) return next();
  // The session endpoints perform the authentication themselves.
  if (c.req.path === "/api/session") return next();

  if (mutation && authDisabled()) return next();
  if (piiRead && authDisabled() && isLocalRequest(c)) return next();

  const expectedToken = apiToken();
  if (!expectedToken) {
    return c.json(
      apiErrorBody(
        "API_NOT_CONFIGURED",
        piiRead
          ? "PII reads require API_TOKEN outside localhost. Set API_TOKEN, or call from localhost for local dev."
          : "API is not configured. Set API_TOKEN, or AUTH_DISABLED=1 for local dev.",
      ),
      503,
    );
  }

  const supplied = extractApiToken(
    c.req.header("authorization"),
    c.req.header("x-api-token")
  );
  if (supplied) {
    if (!tokenMatches(expectedToken, supplied)) {
      return c.json(apiErrorBody("INVALID_API_TOKEN", "Invalid API token"), 403);
    }
    await next();
    return;
  }

  // The web UI authenticates with an HttpOnly session cookie instead of a token.
  const session = verifySessionCookie(
    readCookie(c.req.header("cookie"), SESSION_COOKIE_NAME)
  );
  if (!session) {
    return c.json(apiErrorBody("AUTH_REQUIRED", "API token is required"), 401);
  }

  await next();
});

app.onError((err, c) => {
  const failure = describeApiError(err);
  if (failure.log) {
    if (failure.body.code === "PII_KEY_INVALID") {
      console.error("[api] pii key error", (err as Error).message);
    } else {
      console.error("[api] unhandled error", err);
    }
  }
  return c.json(failure.body, failure.status);
});

// An unknown route is an error like any other: the client gets a code, not the
// plain-text body Hono uses by default.
app.notFound((c) => c.json(apiErrorBody("NOT_FOUND", "Not found"), 404));

// Prometheus metrics
const registry = new Registry();
collectDefaultMetrics({ register: registry, prefix: "jobhooker_" });

const httpRequestsTotal = new Counter({
  name: "jobhooker_http_requests_total",
  help: "Total HTTP requests",
  labelNames: ["method", "path", "status"],
  registers: [registry],
});

const httpRequestDuration = new Histogram({
  name: "jobhooker_http_request_duration_seconds",
  help: "HTTP request latency in seconds",
  labelNames: ["method", "path"],
  buckets: [0.01, 0.05, 0.1, 0.5, 1, 2, 5],
  registers: [registry],
});

app.use("*", async (c, next) => {
  const start = Date.now();
  await next();
  const duration = (Date.now() - start) / 1000;
  httpRequestsTotal.inc({ method: c.req.method, path: c.req.path, status: String(c.res.status) });
  httpRequestDuration.observe({ method: c.req.method, path: c.req.path }, duration);
});

// The health of the connectors, read when Prometheus scrapes the metrics.
// Both gauges share one sourceHealth() query per scrape cycle.
let cachedHealth: { data: Awaited<ReturnType<typeof sourceHealth>>; at: number } | null = null;
async function sharedSourceHealth() {
  const now = Date.now();
  if (cachedHealth && now - cachedHealth.at < 5000) return cachedHealth.data;
  const sql = getSql();
  const data = await sourceHealth(sql);
  cachedHealth = { data, at: now };
  return data;
}

const connectorLastRun = new Gauge({
  name: "jobhooker_connector_last_run_timestamp_seconds",
  help: "The moment of the last run of every connector",
  labelNames: ["source"],
  registers: [registry],
  collect: async function (this: Gauge) {
    for (const health of await sharedSourceHealth()) {
      this.set({ source: health.source }, Date.parse(health.lastRunAt) / 1000);
    }
  },
});

const connectorFailures = new Gauge({
  name: "jobhooker_connector_failures_7d",
  help: "The number of failed runs of every connector in the last seven days",
  labelNames: ["source"],
  registers: [registry],
  collect: async function (this: Gauge) {
    for (const health of await sharedSourceHealth()) {
      this.set({ source: health.source }, health.failures7d);
    }
  },
});

// The depth of the queues, read when Prometheus scrapes the metrics.
const queueDepthGauge = new Gauge({
  name: "jobhooker_queue_depth",
  help: "The number of jobs that wait in every queue",
  labelNames: ["queue"],
  registers: [registry],
  collect: async function (this: Gauge) {
    if (!redisConfigured()) return;
    try {
      for (const [queue, detail] of Object.entries(await queueStatsDetailed())) {
        this.set({ queue }, detail.depth);
      }
    } catch {
      // Redis is not reachable: the gauge keeps the value of the last scrape.
    }
  },
});

const queueFailedGauge = new Gauge({
  name: "jobhooker_queue_failed",
  help: "The number of failed jobs in every queue",
  labelNames: ["queue"],
  registers: [registry],
  collect: async function (this: Gauge) {
    if (!redisConfigured()) return;
    try {
      for (const [queue, detail] of Object.entries(await queueStatsDetailed())) {
        this.set({ queue }, detail.failed);
      }
    } catch {
      // Redis is not reachable: the gauge keeps the value of the last scrape.
    }
  },
});

const llmCacheHits = new Gauge({
  name: "jobhooker_llm_cache_hits_total",
  help: "The number of answers the LLM cache gave",
  registers: [registry],
  collect: async function (this: Gauge) {
    this.set(llmCacheStats.hits);
  },
});

const llmCacheMisses = new Gauge({
  name: "jobhooker_llm_cache_misses_total",
  help: "The number of answers the LLM cache did not have",
  registers: [registry],
  collect: async function (this: Gauge) {
    this.set(llmCacheStats.misses);
  },
});

// Health
app.get("/health", (c) => c.json({ ok: true, service: "job-hooker-api", version: "0.1.0" }));

// Health through the same /api prefix used by the web client
app.get("/api/health", (c) =>
  c.json({ ok: true, service: "job-hooker-api", version: "0.1.0" })
);

// Current master CV
app.get("/api/cv", async (c) => {
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const summary = await getMasterCvSummaryUseCase(sql, userId);
  return c.json({ data: summary });
});

// Full current master CV (structured data)
app.get("/api/cv/current", async (c) => {
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const detail = await getMasterCvDetailUseCase(sql, userId);
  return c.json({ data: detail });
});

// Master CV version history
app.get("/api/cv/versions", async (c) => {
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const versions = await listMasterCvVersionsUseCase(sql, userId);
  return c.json({ data: versions });
});

// Edit current master CV -> new immutable version
app.put("/api/cv/current", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (body === null) {
    return c.json(apiErrorBody("INVALID_JSON", "Invalid JSON body"), 400);
  }
  const patch = cvPatchSchema.parse(body);

  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const result = await editMasterCvUseCase(sql, userId, patch);
  return c.json({ data: result }, 201);
});

// Activate an older version without creating a new one
app.post("/api/cv/:id/activate", async (c) => {
  const id = z.string().uuid().parse(c.req.param("id"));
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const result = await activateMasterCvUseCase(sql, userId, id);
  if (!result) {
    return c.json(
      apiErrorBody("CV_NOT_FOUND", "CV version not found"),
      404,
    );
  }
  return c.json({ data: result });
});

// Upload + parse a master CV (PDF/DOCX/JSON/TXT)
app.post("/api/cv", async (c) => {
  const form = await c.req.formData().catch(() => null);
  if (!form) {
    return c.json(apiErrorBody("INVALID_MULTIPART", "Invalid multipart form"), 400);
  }
  const file = form.get("file");
  if (!file || typeof file === "string") {
    return c.json(
      apiErrorBody("CV_FILE_REQUIRED", "CV file is required (field: file)"),
      400,
    );
  }
  if (file.size > 10 * 1024 * 1024) {
    return c.json(
      apiErrorBody("CV_TOO_LARGE", "CV size must not exceed 10 MB"),
      413,
    );
  }

  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const result = await parseCvUploadUseCase(sql, userId, {
    bytes: new Uint8Array(await file.arrayBuffer()),
    filename: sanitizeUploadFilename(file.name),
  });
  return c.json({ data: result }, 201);
});

// Prometheus metrics endpoint
app.get("/metrics", async (c) => {
  c.header("Content-Type", registry.contentType);
  return c.body(await registry.metrics());
});

// Job search (FTS)
app.get("/api/jobs/search", async (c) => {
  const query = searchSchema.parse(c.req.query());
  const sql = getSql();

  const cursor = query.cursor ? decodeSearchCursor(query.cursor) : null;
  if (query.cursor && !cursor) {
    return c.json(apiErrorBody("INVALID_CURSOR", "Invalid pagination cursor"), 400);
  }

  // Portals the user blocked are hidden here, not at ingest: a portal blocked
  // today also removes the postings that were fetched before.
  const settings = await getUserSettings(sql, await ensureDefaultUser(sql));
  const page = await searchJobsUseCase(sql, {
    ...query,
    blockedDomains: settings.blockedDomains,
    cursor: cursor ?? undefined,
  });
  return c.json({ data: page.items, count: page.items.length, nextCursor: page.nextCursor });
});

// Shortlist with coverage, ordered by match score
app.get("/api/jobs/shortlist", async (c) => {
  const query = shortlistSchema.parse(c.req.query());
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);

  const cursor = query.cursor ? decodeShortlistCursor(query.cursor) : null;
  if (query.cursor && !cursor) {
    return c.json(apiErrorBody("INVALID_CURSOR", "Invalid pagination cursor"), 400);
  }

  try {
    const settings = await getUserSettings(sql, userId);
    const page = await shortlistJobsUseCase(sql, userId, {
      query: query.query,
      limit: query.limit,
      seniority: query.seniority,
      remote: query.remote,
      location: query.location,
      blockedDomains: settings.blockedDomains,
      candidateLimit: query.candidates,
      cursor: cursor ?? undefined,
    });
    return c.json({ data: page.items, count: page.items.length, nextCursor: page.nextCursor });
  } catch (err) {
    if (err instanceof Error && err.message === "No master CV found") {
      return c.json(apiErrorBody("NO_MASTER_CV", "No master CV found"), 422);
    }
    throw err;
  }
});

// Matching insights: the callback rate and the buckets behind it
app.get("/api/matching/insights", async (c) => {
  const query = insightsSchema.parse(c.req.query());
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const insights = await matchingInsightsUseCase(sql, userId, {
    since: query.since,
    minSamples: query.minSamples,
    topBuckets: query.topBuckets,
  });
  return c.json({ data: insights });
});

// Match feedback: dismiss or save a shortlisted job
app.post("/api/jobs/:id/feedback", async (c) => {
  const jobId = z.string().uuid().parse(c.req.param("id"));
  const json = await c.req.json().catch(() => null);
  if (json === null) return c.json(apiErrorBody("INVALID_JSON", "Invalid JSON body"), 400);
  const body = feedbackSchema.parse(json);
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  try {
    const match = await setMatchFeedbackUseCase(sql, userId, jobId, body.kind);
    return c.json({ data: match });
  } catch (err) {
    if (err instanceof Error && err.message === "No master CV found") {
      return c.json(apiErrorBody("NO_MASTER_CV", "No master CV found"), 422);
    }
    if (err instanceof Error && err.message.startsWith("Job not found")) {
      return c.json(apiErrorBody("JOB_NOT_FOUND", "Job not found"), 404);
    }
    throw err;
  }
});

// Tailor CV for job
app.post("/api/tailor", async (c) => {
  const json = await c.req.json().catch(() => null);
  if (json === null) return c.json(apiErrorBody("INVALID_JSON", "Invalid JSON body"), 400);
  const body = tailorSchema.parse(json);
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);

  if (queueEnabled()) {
    const job = await enqueue("tailor", {
      userId,
      jobRef: body.jobId,
      deterministicOnly: body.deterministicOnly,
      maxBulletsPerRole: body.maxBulletsPerRole,
    });
    if (job) return c.json({ data: { queued: true, jobId: job.id } }, 202);
  }

  const result = await tailorJobUseCase(sql, userId, body);
  return c.json({ data: result });
});

// Bulk tailor: N postings → N cv_variants, with a per-item report.
// Runs in-process on purpose: the caller wants the per-item report, and a
// queued job cannot return one. Single tailoring keeps the queue path.
app.post("/api/tailor/bulk", async (c) => {
  const json = await c.req.json().catch(() => null);
  if (json === null) return c.json(apiErrorBody("INVALID_JSON", "Invalid JSON body"), 400);
  const body = bulkTailorSchema.parse(json);
  if (!body.jobIds?.length && !body.top) {
    return c.json(
      apiErrorBody("JOB_IDS_OR_TOP_REQUIRED", "Provide jobIds or top"),
      400,
    );
  }
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  try {
    const result = await bulkTailorJobsUseCase(sql, userId, body);
    return c.json({ data: result });
  } catch (err) {
    if (err instanceof Error && err.message === "No master CV found") {
      return c.json(apiErrorBody("NO_MASTER_CV", "No master CV found"), 422);
    }
    throw err;
  }
});

// Render cv_variant
app.post("/api/render", async (c) => {
  const json = await c.req.json().catch(() => null);
  if (json === null) return c.json(apiErrorBody("INVALID_JSON", "Invalid JSON body"), 400);
  const body = renderSchema.parse(json);
  const sql = getSql();
  const outputs = await renderVariantUseCase(sql, body);
  return c.json({ data: outputs });
});

// One tailored CV with its diff and its violations (JH-056). The render
// endpoint below only ever returned the file; this returns what the file was
// built from, so the UI can show what the tailor changed.
app.get("/api/variants/:variantId", async (c) => {
  const variantId = z.string().uuid().parse(c.req.param("variantId"));
  const sql = getSql();
  const variant = await getCvVariantUseCase(sql, variantId);
  return c.json({ data: variant });
});

// Download a rendered cv_variant directly (PDF/DOCX/TXT)
app.get("/api/variants/:variantId/render/:format", async (c) => {
  const variantId = z.string().uuid().parse(c.req.param("variantId"));
  const format = z.enum(["pdf", "docx", "txt"]).parse(c.req.param("format"));
  const sql = getSql();
  const file = await renderVariantFileUseCase(sql, { variantId, format });
  return c.body(new Uint8Array(file.bytes), 200, {
    "Content-Type": file.contentType,
    "Content-Disposition": `attachment; filename="${file.filename}"`,
  });
});

// Create application
app.post("/api/applications", async (c) => {
  const json = await c.req.json().catch(() => null);
  if (json === null) return c.json(apiErrorBody("INVALID_JSON", "Invalid JSON body"), 400);
  const body = applySchema.parse(json);
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const app = await createApplicationUseCase(sql, userId, body);
  return c.json({ data: app }, 201);
});

// Record applications for many postings (JH-052).
// Nothing is filled and nothing is submitted: this only writes the rows.
app.post("/api/apply/bulk", async (c) => {
  const json = await c.req.json().catch(() => null);
  if (json === null) return c.json(apiErrorBody("INVALID_JSON", "Invalid JSON body"), 400);
  const body = bulkApplySchema.parse(json);
  if (!body.jobIds?.length && !body.top) {
    return c.json(
      apiErrorBody("JOB_IDS_OR_TOP_REQUIRED", "Provide jobIds or top"),
      400,
    );
  }
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const result = await bulkApplyUseCase(sql, userId, body);
  return c.json({ data: result });
});

// Fill the ATS form of an application and stop at the review page (JH-052).
app.post("/api/apply/prepare", async (c) => {
  const json = await c.req.json().catch(() => null);
  if (json === null) return c.json(apiErrorBody("INVALID_JSON", "Invalid JSON body"), 400);
  const body = prepareSchema.parse(json);
  if (!body.jobId && !body.applicationId) {
    return c.json(
      apiErrorBody(
        "JOB_ID_OR_APPLICATION_ID_REQUIRED",
        "Provide jobId or applicationId",
      ),
      400,
    );
  }
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  try {
    const result = await prepareApplicationUseCase(sql, userId, body);
    return c.json({ data: result });
  } catch (err) {
    if (err instanceof Error && err.message === "This posting has no URL to open") {
      return c.json(apiErrorBody("POSTING_HAS_NO_URL", err.message), 422);
    }
    throw err;
  }
});

// Send one application (JH-086). The only route that ends with a real send.
// Without `confirm` it refuses; `dryRun` reports what would happen.
app.post("/api/apply/submit", async (c) => {
  const json = await c.req.json().catch(() => null);
  if (json === null) return c.json(apiErrorBody("INVALID_JSON", "Invalid JSON body"), 400);
  const body = submitSchema.parse(json);
  if (!body.applicationId && !body.jobId) {
    return c.json(
      apiErrorBody(
        "JOB_ID_OR_APPLICATION_ID_REQUIRED",
        "Provide jobId or applicationId",
      ),
      400,
    );
  }
  if (body.confirm !== true && body.dryRun !== true) {
    return c.json(
      apiErrorBody(
        "SUBMIT_CONSENT_REQUIRED",
        "Auto-submit needs confirm: true. Use dryRun: true to preview it.",
      ),
      400,
    );
  }
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  try {
    const result = await submitApplicationUseCase(sql, userId, body);
    return c.json({ data: result });
  } catch (err) {
    if (err instanceof Error && err.message === "This posting has no URL to open") {
      return c.json(apiErrorBody("POSTING_HAS_NO_URL", err.message), 422);
    }
    throw err;
  }
});

// The receipt of a submit attempt.
app.get("/api/apply/submission/:applicationId", async (c) => {
  const applicationId = z.string().uuid().parse(c.req.param("applicationId"));
  const sql = getSql();
  const record = await getApplySubmissionUseCase(sql, applicationId);
  if (!record) {
    return c.json(
      apiErrorBody("APPLY_SUBMISSION_NOT_FOUND", "No submission recorded for this application"),
      404,
    );
  }
  return c.json({ data: record });
});

// The stored preparation of an application, for the review page.
app.get("/api/apply/review/:applicationId", async (c) => {
  const applicationId = z.string().uuid().parse(c.req.param("applicationId"));
  const sql = getSql();
  const review = await getApplyReviewUseCase(sql, applicationId);
  if (!review) {
    return c.json(
      apiErrorBody(
        "APPLY_REVIEW_NOT_FOUND",
        "No preparation found for this application",
      ),
      404,
    );
  }
  return c.json({ data: review });
});

// The review screenshot of a prepared application.
app.get("/api/apply/screenshot/:applicationId", async (c) => {
  const applicationId = z.string().uuid().parse(c.req.param("applicationId"));
  const sql = getSql();
  const { getApplyPreparation } = await import("@jh/db");
  const preparation = await getApplyPreparation(sql, applicationId);
  if (!preparation?.screenshotPath) {
    return c.json(
      apiErrorBody("SCREENSHOT_NOT_FOUND", "No screenshot for this application"),
      404,
    );
  }
  // Guard against path traversal: the screenshot must live under var/artifacts/.
  const resolved = resolve(preparation.screenshotPath);
  const allowedDir = resolve("var/artifacts");
  if (!resolved.startsWith(allowedDir + "/") && resolved !== allowedDir) {
    return c.json(
      apiErrorBody("SCREENSHOT_NOT_FOUND", "Screenshot path is outside the allowed directory"),
      404,
    );
  }
  const file = Bun.file(preparation.screenshotPath);
  if (!(await file.exists())) {
    return c.json(
      apiErrorBody("SCREENSHOT_NOT_FOUND", "The screenshot is gone from disk"),
      404,
    );
  }
  return c.body(new Uint8Array(await file.arrayBuffer()), 200, {
    "Content-Type": "image/png",
    "Cache-Control": "no-store",
  });
});


// The answers of one application: global defaults with this application's own
// answers on top (the same merge the autofill runner uses).
app.get("/api/applications/:id/answers", async (c) => {
  const applicationId = z.string().uuid().parse(c.req.param("id"));
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const result = await getApplicationAnswersUseCase(sql, userId, applicationId);
  if (!result) {
    return c.json(apiErrorBody("APPLICATION_NOT_FOUND", "No such application"), 404);
  }
  return c.json({ data: result });
});

// Save answers for one application only. The global answers are left alone, and
// an unknown key or a bad value is rejected instead of silently stored.
app.put("/api/applications/:id/answers", async (c) => {
  const applicationId = z.string().uuid().parse(c.req.param("id"));
  const json = await c.req.json().catch(() => null);
  if (json === null) {
    return c.json(apiErrorBody("INVALID_JSON", "Invalid JSON body"), 400);
  }
  const patch = parseAnswersPatch(json);
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const result = await saveApplicationAnswersUseCase(sql, userId, applicationId, patch);
  if (!result) {
    return c.json(apiErrorBody("APPLICATION_NOT_FOUND", "No such application"), 404);
  }
  return c.json({ data: result });
});

// Get application by job ID
app.get("/api/applications/job/:jobId", async (c) => {
  const jobId = c.req.param("jobId");
  const sql = getSql();
  const app = await getApplicationUseCase(sql, jobId);
  if (!app) {
    return c.json(
      apiErrorBody("APPLICATION_NOT_FOUND", "Application not found"),
      404,
    );
  }
  return c.json({ data: app });
});

// List applications
app.get("/api/applications", async (c) => {
  const query = trackListSchema.parse(c.req.query());
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);

  const decoded = query.cursor ? decodeApplicationCursor(query.cursor) : null;
  if (query.cursor && !decoded) {
    return c.json(apiErrorBody("INVALID_CURSOR", "Invalid pagination cursor"), 400);
  }
  const cursor = decoded ?? undefined;

  const page = await listApplicationsUseCase(sql, userId, {
    status: query.status,
    search: query.search,
    limit: query.limit,
    cursor,
  });
  return c.json({ data: page.items, count: page.items.length, nextCursor: page.nextCursor });
});

// Follow-up check
app.get("/api/applications/followup", async (c) => {
  const query = followupSchema.parse(c.req.query());
  const sql = getSql();
  const apps = await getStaleApplicationsUseCase(sql, query.days);
  return c.json({ data: apps, count: apps.length });
});

// Record outcome
app.post("/api/applications/:id/outcome", async (c) => {
  const applicationId = z.string().uuid().parse(c.req.param("id"));
  const json = await c.req.json().catch(() => null);
  if (json === null) return c.json(apiErrorBody("INVALID_JSON", "Invalid JSON body"), 400);
  const body = outcomeSchema.parse(json);
  if (body.applicationId && body.applicationId !== applicationId) {
    return c.json(
      apiErrorBody("APPLICATION_ID_MISMATCH", "applicationId mismatch"),
      400,
    );
  }
  const sql = getSql();
  const event = await recordOutcomeUseCase(sql, { ...body, applicationId });
  return c.json({ data: event });
});

// ============ SETTINGS ============

const settingsSchema = z.object({
  searchDefaults: z
    .object({
      keywords: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
      location: z.string().trim().max(120).optional(),
      remote: z.boolean().optional(),
    })
    .optional(),
  llm: z
    .object({
      provider: z.string().trim().min(1).max(40).optional(),
      model: z.string().trim().max(120).optional(),
    })
    .optional(),
  /** Opt-in for sending CV content to the LLM provider (NFR-5). */
  llmEnabled: z.boolean().optional(),
  /**
   * Hosts whose postings are hidden. An empty list unblocks everything; the
   * entries are normalized (URL → host) before they are stored.
   */
  blockedDomains: z.array(z.string().trim().min(1).max(200)).max(100).optional(),
  // Write-only: the API never returns the webhook URL, only whether one is set.
  alertWebhook: z.string().trim().url().max(500).optional(),
  /**
   * Removes the stored webhook. Clearing is always explicit: a write that does
   * not mention the webhook leaves the stored one alone, so a client that
   * cannot read the URL can never drop it by accident.
   */
  clearAlertWebhook: z.boolean().optional(),
});

// Read the settings of the current user. Safe to expose: no secrets in it.
app.get("/api/settings", async (c) => {
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const settings = await getUserSettings(sql, userId);
  return c.json({ data: settings });
});

// Update the settings of the current user.
app.put("/api/settings", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (body === null) {
    return c.json(apiErrorBody("INVALID_JSON", "Invalid JSON body"), 400);
  }
  const patch = settingsSchema.parse(body);

  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const settings = await saveUserSettings(sql, userId, {
    searchDefaults: patch.searchDefaults,
    llm: patch.llm,
    llmEnabled: patch.llmEnabled,
    blockedDomains: patch.blockedDomains,
    alertWebhook: patch.clearAlertWebhook ? null : patch.alertWebhook,
  });
  return c.json({ data: settings });
});

// ============ APPLICATION ANSWERS ============

// Read the application answers (the "answers.json") of the current user.
app.get("/api/answers", async (c) => {
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const settings = await getUserSettings(sql, userId);
  return c.json({ data: parseAnswers(settings.answers) });
});

// Update the application answers. Only the fields that are sent are changed: a
// partial body never resets the answers it leaves out, and an unknown key or a
// bad value is rejected instead of silently stored.
app.put("/api/answers", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (body === null) {
    return c.json(apiErrorBody("INVALID_JSON", "Invalid JSON body"), 400);
  }
  const patch = parseAnswersPatch(body);

  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const current = parseAnswers((await getUserSettings(sql, userId)).answers);
  const answers = applyAnswersPatch(current, patch);
  const settings = await saveUserSettings(sql, userId, { answers });
  return c.json({ data: parseAnswers(settings.answers) });
});

// ============ ANSWER BANK ============

const answerBankSchema = z.object({
  question: z.string().trim().min(1).max(300),
  answer: z.string().trim().min(1).max(2000),
  /** "company" limits the answer to the postings of `company`. */
  scope: z.enum(["generic", "company"]).optional(),
  company: z.string().trim().max(120).optional(),
});

// The questions an ATS asks that the fixed answers do not cover.
app.get("/api/answer-bank", async (c) => {
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  return c.json({ data: await listAnswerBank(sql, userId) });
});

// Adds an answer, or replaces the answer of the same question.
app.post("/api/answer-bank", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (body === null) {
    return c.json(apiErrorBody("INVALID_JSON", "Invalid JSON body"), 400);
  }
  const input = answerBankSchema.parse(body);

  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  try {
    return c.json({ data: await saveAnswerBankEntry(sql, userId, input) });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not save the answer";
    return c.json(apiErrorBody("VALIDATION_FAILED", message), 400);
  }
});

app.delete("/api/answer-bank/:id", async (c) => {
  const id = z.string().uuid().parse(c.req.param("id"));
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const deleted = await deleteAnswerBankEntry(sql, userId, id);
  if (!deleted) {
    return c.json(apiErrorBody("NOT_FOUND", "Answer not found"), 404);
  }
  return c.json({ data: { deleted: true } });
});

// Exchange the API token for an HttpOnly session cookie (used by the web UI).
app.post("/api/session", async (c) => {
  const body = await c.req.json().catch(() => null);
  const token = body && typeof body.token === "string" ? body.token : "";
  const expected = apiToken();
  if (!expected) {
    return c.json(apiErrorBody("API_NOT_CONFIGURED", "API is not configured"), 503);
  }
  if (!token || !tokenMatches(expected, token)) {
    return c.json(apiErrorBody("INVALID_API_TOKEN", "Invalid API token"), 403);
  }

  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const secure = (c.req.header("x-forwarded-proto") ?? "").includes("https");
  c.header("Set-Cookie", sessionCookieHeader(userId, process.env, secure));
  return c.json({ data: { authenticated: true } });
});

// Report whether the current browser has a valid session.
app.get("/api/session", (c) => {
  const session = verifySessionCookie(
    readCookie(c.req.header("cookie"), SESSION_COOKIE_NAME)
  );
  return c.json({ data: { authenticated: Boolean(session) } });
});

// Drop the session cookie.
app.delete("/api/session", (c) => {
  c.header("Set-Cookie", clearSessionCookieHeader());
  return c.json({ data: { authenticated: false } });
});

// ============ PRIVACY & RETENTION ============

// The data retention policy: how long each table is kept and why.
app.get("/api/privacy/policy", (c) => c.json({ data: retentionPolicyUseCase() }));

// Everything the database holds about the current user, in one document.
app.get("/api/privacy/export", async (c) => {
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const data = await exportUserDataUseCase(sql, userId);
  return c.json({ data });
});

// Remove the personal data of the current user. The account stays; the
// preferences come back empty.
app.delete("/api/privacy/data", async (c) => {
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const result = await deleteUserDataUseCase(sql, userId);
  return c.json({ data: result });
});

// Remove the personal data of the current user and the account itself.
app.delete("/api/privacy/account", async (c) => {
  const sql = getSql();
  const userId = await ensureDefaultUser(sql);
  const result = await deleteUserDataUseCase(sql, userId, { account: true });
  return c.json({ data: result });
});

// Ingest jobs
app.post("/api/ingest", async (c) => {
  const json = await c.req.json().catch(() => null);
  if (json === null) return c.json(apiErrorBody("INVALID_JSON", "Invalid JSON body"), 400);
  const body = ingestSchema.parse(json);

  if (queueEnabled()) {
    const job = await enqueue("ingest", body);
    if (job) return c.json({ data: { queued: true, jobId: job.id } }, 202);
  }

  const sql = getSql();
  // Without a queue the ingest runs here: it walks every source and takes
  // minutes, so the client has to wait for it.
  const report = await ingestJobsUseCase(sql, body);
  return c.json({ data: report });
});

// Queue status (optional; the producer can be disabled)
app.get("/api/queue/stats", async (c) => {
  if (!queueEnabled()) return c.json({ data: { enabled: false } });
  return c.json({ data: { enabled: true, ...(await queueStats()) } });
});

// Source health
app.get("/api/sources/health", async (c) => {
  const sql = getSql();
  const health = await getSourceHealthUseCase(sql);
  return c.json({ data: health });
});

// The alerts of the current state. Sending them is the job of the worker, so
// this endpoint only shows what would be sent.
app.get("/api/alerts", async (c) => {
  const sql = getSql();
  const connectors = await sourceHealth(sql);
  let queueDepth: Record<string, number> = {};
  let queueFailed: Record<string, number> = {};
  if (queueEnabled()) {
    try {
      const queues = await queueStatsDetailed();
      queueDepth = Object.fromEntries(Object.entries(queues).map(([q, d]) => [q, d.depth]));
      queueFailed = Object.fromEntries(Object.entries(queues).map(([q, d]) => [q, d.failed]));
    } catch {
      // Redis is not reachable: the queues are simply not part of the alerts.
    }
  }

  const alerts = evaluateAlerts({ connectors, queueDepth, queueFailed, apiReachable: true });
  const settings = await getUserSettings(sql, await ensureDefaultUser(sql));
  const webhookConfigured =
    settings.hasAlertWebhook || Boolean(process.env.SLACK_WEBHOOK || process.env.GENERIC_WEBHOOK);
  return c.json({ data: { alerts, webhookConfigured } });
});

// Application stats
app.get("/api/applications/stats", async (c) => {
  const sql = getSql();
  const stats = await getApplicationStatsUseCase(sql);
  return c.json({ data: stats });
});

// Dashboard stats
app.get("/api/stats", async (c) => {
  const sql = getSql();
  return c.json({ data: await getDashboardStatsUseCase(sql) });
});

export default app;