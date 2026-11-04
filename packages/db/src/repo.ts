/**
 * Ingest repository: the only path that writes jobs. All operations are idempotent.
 * Key rule: ONE job row = one real job posting (unique dedupe_key), with many
 * job_source rows pointing at the listing on each board.
 */
import type { ConnectorRunSummary, ConnectorStatus, NormalizedJob } from "@jh/core";
import type { Sql, TransactionSql } from "postgres";
import {
  decodePiiPayload,
  decodePiiText,
  encodePiiPayload,
  encodePiiText,
} from "./pii.ts";

/** JSONB params must go through `sql.json()` so they are not stored as a string. */
type JsonInput = Parameters<Sql["json"]>[0];

export interface IngestStats {
  seen: number;
  inserted: number;
  mergedSource: number;
  updated: number;
}

export interface PersistOptions {
  /** user_id for the audit trail; the job posting itself is global (not per-user). */
  userId?: string;
}

/**
 * Persists one job posting idempotently:
 * - if dedupe_key already exists → reuse the existing job (cross-source dedupe, FR-JOB-3)
 * - if (source, source_job_id) already exists → update last_seen_at/url
 * - if new → insert job + job_source in a single transaction
 */
export async function persistJob(sql: Sql, job: NormalizedJob): Promise<"inserted" | "merged" | "updated"> {
  const result = await sql.begin(async (tx) => {
    const existing = await tx`
      SELECT id FROM job WHERE dedupe_key = ${job.dedupeKey} LIMIT 1`;
    let jobId: string;

    if (existing.length > 0) {
      jobId = existing[0]!.id as string;
      // Content is filled, never overwritten: two boards can describe the same
      // posting differently, but an empty description can only get better. Without
      // this a row ingested before its connector learned to read descriptions
      // stays empty forever, no matter how often it is seen again.
      await tx`
        UPDATE job SET
          last_seen_at = now(),
          is_active = true,
          description_hash = CASE
            WHEN description IS NULL OR length(btrim(description)) = 0 THEN ${job.descriptionHash}
            ELSE description_hash
          END,
          description = COALESCE(NULLIF(btrim(description), ''), ${job.description ?? null})
        WHERE id = ${jobId}`;
    } else {
      const companyId = job.company
        ? await upsertCompany(tx, job.company, job.companyNorm)
        : null;
      const inserted = await tx`
        INSERT INTO job (
          company_id, title, title_norm, location, location_norm, remote, seniority,
          salary_min, salary_max, currency, description, description_hash, dedupe_key, posted_at
        ) VALUES (
          ${companyId}, ${job.title}, ${job.titleNorm}, ${job.location ?? null}, ${job.locationNorm},
          ${job.remote ?? null}, ${job.seniority ?? null},
          ${job.salary?.min ?? null}, ${job.salary?.max ?? null}, ${job.salary?.currency ?? null},
          ${job.description ?? null}, ${job.descriptionHash}, ${job.dedupeKey},
          ${job.postedAt ? new Date(job.postedAt) : null}
        )
        RETURNING id`;
      jobId = inserted[0]!.id as string;
    }

    const src = await tx`
      INSERT INTO job_source (job_id, source, source_job_id, url, raw)
      VALUES (${jobId}, ${job.source}, ${job.sourceJobId}, ${job.url},
              ${job.raw === undefined ? null : tx.json(job.raw as JsonInput)})
      ON CONFLICT (source, source_job_id) DO UPDATE
        SET url = EXCLUDED.url, job_id = EXCLUDED.job_id
      RETURNING (xmax = 0) AS was_insert`;

    const wasInsert = src[0]?.was_insert as boolean | undefined;
    if (existing.length > 0) return "merged";
    return wasInsert === false ? "updated" : "inserted";
  });

  return result as "inserted" | "merged" | "updated";
}

async function upsertCompany(
  tx: TransactionSql,
  name: string,
  nameNorm: string,
): Promise<string> {
  const rows = await tx`
    INSERT INTO company (name, name_norm) VALUES (${name}, ${nameNorm})
    ON CONFLICT (name_norm) DO UPDATE SET name = EXCLUDED.name
    RETURNING id`;
  return rows[0]!.id as string;
}

export async function startConnectorRun(sql: Sql, source: string): Promise<string> {
  const rows = await sql`
    INSERT INTO connector_run (source, status) VALUES (${source}, 'running') RETURNING id`;
  return String(rows[0]!.id);
}

export async function finishConnectorRun(
  sql: Sql,
  id: string,
  summary: ConnectorRunSummary,
): Promise<void> {
  await sql`
    UPDATE connector_run SET
      finished_at = now(), records = ${summary.records}, inserted = ${summary.inserted},
      updated = ${summary.updated}, status = ${summary.status},
      error = ${summary.error ?? null}, duration_ms = ${summary.durationMs}
    WHERE id = ${id}`;
}

/**
 * Status rule (FR-JOB-2 AC2): "200 but empty" is DEGRADED, not ok.
 * This prevents silent failures like SmartRecruiters (tech spec §6.3).
 */
export function classifyConnectorStatus(
  records: number,
  expectedMinRecords: number,
  error?: string,
): ConnectorStatus {
  if (error) return "failed";
  if (records === 0) return "degraded";
  if (expectedMinRecords > 0 && records < expectedMinRecords) return "degraded";
  return "ok";
}

export interface SourceHealth {
  source: string;
  lastStatus: ConnectorStatus;
  lastRunAt: string;
  records: number;
  runs7d: number;
  failures7d: number;
}

export async function sourceHealth(sql: Sql): Promise<SourceHealth[]> {
  const rows = await sql`
    WITH latest AS (
      SELECT DISTINCT ON (source) source, status, started_at, records
      FROM connector_run ORDER BY source, started_at DESC
    ), agg AS (
      SELECT source,
             count(*) FILTER (WHERE started_at > now() - interval '7 days') AS runs7d,
             count(*) FILTER (WHERE started_at > now() - interval '7 days'
                              AND status IN ('failed','degraded')) AS failures7d
      FROM connector_run GROUP BY source
    )
    SELECT l.source, l.status, l.started_at, l.records,
           COALESCE(a.runs7d, 0) AS runs7d, COALESCE(a.failures7d, 0) AS failures7d
    FROM latest l LEFT JOIN agg a ON a.source = l.source
    ORDER BY l.source`;
  return rows.map((r) => ({
    source: r.source as string,
    lastStatus: r.status as ConnectorStatus,
    lastRunAt: (r.started_at as Date).toISOString(),
    records: Number(r.records),
    runs7d: Number(r.runs7d),
    failures7d: Number(r.failures7d),
  }));
}

export async function countJobs(sql: Sql): Promise<number> {
  const rows = await sql`SELECT count(*)::int AS n FROM job`;
  return Number(rows[0]!.n);
}

export async function countSources(sql: Sql): Promise<number> {
  const rows = await sql`SELECT count(DISTINCT source)::int AS n FROM job_source`;
  return Number(rows[0]!.n);
}

// ============ MASTER CV ============

export interface SavedMasterCv {
  id: string;
  version: number;
  factsCount: number;
}

/**
 * Stores the master CV as a new version and deactivates the previous one.
 * Atomic facts are stored too because the anti-fabrication verifier relies on them.
 */
export async function saveMasterCv(
  sql: Sql,
  userId: string,
  data: unknown,
  sourceKind: string,
  options: { sourcePath?: string; facts?: CvFactInput[] } = {},
): Promise<SavedMasterCv> {
  return sql.begin(async (tx) => {
    const prev = await tx`
      SELECT COALESCE(MAX(version), 0) AS v FROM master_cv WHERE user_id = ${userId}`;
    const version = Number(prev[0]!.v) + 1;
    await tx`UPDATE master_cv SET is_current = false WHERE user_id = ${userId} AND is_current`;
    const inserted = await tx`
      INSERT INTO master_cv (user_id, version, is_current, source_path, source_kind, data)
      VALUES (${userId}, ${version}, true, ${options.sourcePath ?? null}, ${sourceKind},
              ${tx.json((await encodePiiPayload(data)) as JsonInput)})
      RETURNING id`;
    const masterId = inserted[0]!.id as string;

    const facts = options.facts ?? [];
    // Pre-encode PII texts in parallel, then insert sequentially.
    const encodedTexts = await Promise.all(
      facts.map((f) => encodePiiText(f.text)),
    );
    for (let fi = 0; fi < facts.length; fi++) {
      const fact = facts[fi]!;
      await tx`
        INSERT INTO cv_fact (master_cv_id, kind, text, entities, numbers, provenance)
        VALUES (${masterId}, ${fact.kind}, ${encodedTexts[fi]!},
                ${fact.entities}, ${fact.numbers}, ${tx.json(fact.provenance as JsonInput)})`;
    }
    return { id: masterId, version, factsCount: facts.length };
  });
}

export interface CvFactInput {
  kind: string;
  text: string;
  entities: string[];
  numbers: string[];
  provenance: Record<string, unknown>;
}

/** Read-only lookup used by commands that must not write (e.g. the scorecard). */
export async function findUserByEmail(sql: Sql, email = "dev@local"): Promise<string | null> {
  // Look up user by email for CLI and internal utility use.
  const rows = await sql`SELECT id FROM app_user WHERE email = ${email} LIMIT 1`;
  return (rows[0]?.id as string | undefined) ?? null;
}

/** Creates/finds the dev user without login. */
export async function ensureDefaultUser(sql: Sql, email = "dev@local"): Promise<string> {
  const rows = await sql`
    INSERT INTO app_user (email) VALUES (${email})
    ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
    RETURNING id`;
  return rows[0]!.id as string;
}

function parseStoredJson<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

export async function currentMasterCv(sql: Sql, userId: string): Promise<{
  id: string; version: number; data: MasterCvJson; sourceKind: string;
  sourcePath: string | null; createdAt: string;
} | null> {
  const rows = await sql`
    SELECT id, version, data, source_kind, source_path, created_at FROM master_cv
    WHERE user_id = ${userId} AND is_current LIMIT 1`;
  if (rows.length === 0) return null;
  const row = rows[0]!;
  return {
    id: row.id as string,
    version: Number(row.version),
    data: (await decodePiiPayload(row.data)) as MasterCvJson,
    sourceKind: row.source_kind as string,
    sourcePath: (row.source_path as string | null) ?? null,
    createdAt: (row.created_at as Date).toISOString(),
  };
}

export interface MasterCvVersionRow {
  id: string;
  version: number;
  isCurrent: boolean;
  sourceKind: string;
  sourcePath: string | null;
  createdAt: string;
  facts: number;
}

export async function listMasterCvVersions(
  sql: Sql,
  userId: string,
): Promise<MasterCvVersionRow[]> {
  const rows = await sql`
    SELECT m.id, m.version, m.is_current, m.source_kind, m.source_path, m.created_at,
           count(f.id)::int AS facts
    FROM master_cv m
    LEFT JOIN cv_fact f ON f.master_cv_id = m.id
    WHERE m.user_id = ${userId}
    GROUP BY m.id
    ORDER BY m.version DESC`;
  return rows.map((row) => ({
    id: row.id as string,
    version: Number(row.version),
    isCurrent: Boolean(row.is_current),
    sourceKind: row.source_kind as string,
    sourcePath: (row.source_path as string | null) ?? null,
    createdAt: (row.created_at as Date).toISOString(),
    facts: Number(row.facts),
  }));
}

/** Makes an older version current without creating a new one. */
export async function activateMasterCv(
  sql: Sql,
  userId: string,
  masterCvId: string,
): Promise<{ id: string; version: number } | null> {
  return sql.begin(async (tx) => {
    const target = await tx`
      SELECT id, version FROM master_cv
      WHERE id = ${masterCvId} AND user_id = ${userId} LIMIT 1`;
    if (target.length === 0) return null;
    await tx`
      UPDATE master_cv SET is_current = false
      WHERE user_id = ${userId} AND is_current AND id <> ${masterCvId}`;
    const updated = await tx`
      UPDATE master_cv SET is_current = true
      WHERE id = ${masterCvId}
      RETURNING id, version`;
    return {
      id: updated[0]!.id as string,
      version: Number(updated[0]!.version),
    };
  });
}

/** Minimal shape that always exists in the `master_cv.data` column. */
export interface MasterCvJson {
  contact: { name: string; email?: string; phone?: string; links: string[] };
  summary?: string;
  experience: { company: string; title: string; bullets: string[] }[];
  education: { institution: string }[];
  skills: string[];
}

// ============ CV VARIANT (tailoring result) ============

export interface SaveVariantInput {
  masterCvId: string;
  jobId: string | null;
  template?: string;
  data: unknown;
  factMap: Record<string, string>;
  diffSummary: unknown;
  violationLog: unknown[];
}

export async function saveCvVariant(sql: Sql, input: SaveVariantInput): Promise<string> {
  const rows = await sql`
    INSERT INTO cv_variant (master_cv_id, job_id, template, data, fact_map, diff_summary, violation_log)
    VALUES (${input.masterCvId}, ${input.jobId}, ${input.template ?? "ats-classic"},
            ${sql.json((await encodePiiPayload(input.data)) as JsonInput)}, ${sql.json(input.factMap as JsonInput)},
            ${sql.json(input.diffSummary as JsonInput)}, ${sql.json(input.violationLog as JsonInput)})
    RETURNING id`;
  return rows[0]!.id as string;
}

export type RenderFormat = "pdf" | "docx" | "txt";

export interface VariantRenderMetadata {
  format: RenderFormat;
  /** Artifact path for server-side rendering; null for in-memory rendering. */
  path: string | null;
  size: number;
  createdAt: string;
  violations: string[];
}

/** Stores/merges per-format render metadata in `cv_variant.renders`. */
export async function saveCvVariantRender(
  sql: Sql,
  variantId: string,
  format: RenderFormat,
  metadata: VariantRenderMetadata,
): Promise<void> {
  const rows = await sql`
    UPDATE cv_variant
    SET renders = COALESCE(renders, '{}'::jsonb) || ${sql.json({ [format]: metadata } as unknown as JsonInput)}
    WHERE id = ${variantId}
    RETURNING id`;
  if (rows.length === 0) throw new Error(`cv_variant not found: ${variantId}`);
}

export async function getCvVariantRenders(
  sql: Sql,
  variantId: string,
): Promise<Record<string, VariantRenderMetadata> | null> {
  const rows = await sql`SELECT renders FROM cv_variant WHERE id = ${variantId} LIMIT 1`;
  if (rows.length === 0) return null;
  return parseStoredJson<Record<string, VariantRenderMetadata>>(rows[0]!.renders);
}

export interface JobRow {
  id: string;
  title: string;
  description: string | null;
  company: string | null;
  url: string | null;
  sources: string | null;
}

export interface JobSummary {
  id: string;
  title: string;
  company: string | null;
}

/** Titles + companies for a set of postings; used to label bulk reports. */
export async function findJobSummaries(
  sql: Sql,
  jobIds: string[],
): Promise<Map<string, JobSummary>> {
  const summaries = new Map<string, JobSummary>();
  if (jobIds.length === 0) return summaries;
  const rows = await sql`
    SELECT j.id, j.title, c.name AS company
    FROM job j LEFT JOIN company c ON c.id = j.company_id
    WHERE j.id = ANY(${jobIds}::uuid[])`;
  for (const row of rows) {
    summaries.set(row.id as string, {
      id: row.id as string,
      title: row.title as string,
      company: (row.company as string | null) ?? null,
    });
  }
  return summaries;
}

/**
 * Existing cv_variants for a set of postings, keyed by job id.
 * A posting that already has a variant does not need to be tailored again.
 */
export async function findVariantsForJobs(
  sql: Sql,
  masterCvId: string,
  jobIds: string[],
): Promise<Map<string, string>> {
  const variants = new Map<string, string>();
  if (jobIds.length === 0) return variants;
  // DISTINCT ON (job_id) with created_at DESC returns the most recent variant
  // per job — that is the one `apply` should record. (Previously the plain
  // ascending ORDER BY meant the oldest variant won, so a re-tailor was ignored.)
  const rows = await sql`
    SELECT DISTINCT ON (job_id) job_id, id FROM cv_variant
    WHERE master_cv_id = ${masterCvId} AND job_id = ANY(${jobIds}::uuid[])
    ORDER BY job_id, created_at DESC`;
  for (const row of rows) {
    variants.set(row.job_id as string, row.id as string);
  }
  return variants;
}

/**
 * Finds a job posting for tailoring: by full UUID, or by title match.
 * Deliberately avoids LIKE on the description: too slow and not deterministic.
 */
export async function findJobForTailoring(sql: Sql, ref: string): Promise<JobRow | null> {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref);
  const rows = isUuid
    ? await sql`
        SELECT j.id, j.title, j.description, c.name AS company,
               (SELECT string_agg(DISTINCT source, ',') FROM job_source js WHERE js.job_id = j.id) AS sources,
               (SELECT url FROM job_source js WHERE js.job_id = j.id ORDER BY first_seen_at LIMIT 1) AS url
        FROM job j LEFT JOIN company c ON c.id = j.company_id WHERE j.id = ${ref} LIMIT 1`
    : await sql`
        SELECT j.id, j.title, j.description, c.name AS company,
               (SELECT string_agg(DISTINCT source, ',') FROM job_source js WHERE js.job_id = j.id) AS sources,
               (SELECT url FROM job_source js WHERE js.job_id = j.id ORDER BY first_seen_at LIMIT 1) AS url
        FROM job j LEFT JOIN company c ON c.id = j.company_id
        WHERE j.title ILIKE ${"%" + ref + "%"} AND j.description IS NOT NULL
        ORDER BY j.first_seen_at DESC LIMIT 1`;
  if (rows.length === 0) return null;
  const row = rows[0]!;
  return {
    id: row.id as string,
    title: row.title as string,
    description: (row.description as string | null) ?? null,
    company: (row.company as string | null) ?? null,
    url: (row.url as string | null) ?? null,
    sources: (row.sources as string | null) ?? null,
  };
}

// ============ EMBEDDING ============

export interface JobEmbeddingRow {
  jobId: string;
  model: string;
  vector: number[];
}

export async function jobEmbeddingTableExists(sql: Sql): Promise<boolean> {
  try {
    const rows = await sql`
      SELECT to_regclass('public.job_embedding') IS NOT NULL AS table_exists`;
    return Boolean(rows[0]?.table_exists);
  } catch {
    return false;
  }
}

/** True if the `job_embedding` table exists and already holds at least one vector. */
export async function jobEmbeddingsAvailable(sql: Sql): Promise<boolean> {
  if (!(await jobEmbeddingTableExists(sql))) return false;
  const rows = await sql`SELECT EXISTS (SELECT 1 FROM job_embedding LIMIT 1) AS has_rows`;
  return Boolean(rows[0]?.has_rows);
}

export async function saveJobEmbeddings(sql: Sql, rows: JobEmbeddingRow[]): Promise<number> {
  if (rows.length === 0) return 0;
  try {
    await sql.begin(async (tx) => {
      for (const row of rows) {
        // Guard: a non-finite element (NaN/Infinity) would produce invalid SQL.
        if (!row.vector.every((n) => Number.isFinite(n))) {
          throw new Error(`Invalid embedding vector for job ${row.jobId}: non-finite value`);
        }
        const literal = `[${row.vector.join(",")}]`;
        await tx`
          INSERT INTO job_embedding (job_id, model, vector)
          VALUES (${row.jobId}, ${row.model}, ${literal}::vector)
          ON CONFLICT (job_id) DO UPDATE SET
            model = EXCLUDED.model,
            vector = EXCLUDED.vector`;
      }
    });
    return rows.length;
  } catch (err) {
    // Table does not exist yet (pgvector not enabled) — enrich may still succeed.
    if (typeof err === "object" && err !== null && "code" in err && err.code === "42P01") {
      return 0;
    }
    throw err;
  }
}

/** Atomic facts belonging to the active master CV. */
export async function factsForMasterCv(sql: Sql, masterCvId: string): Promise<CvFactInput[]> {
  const rows = await sql`
    SELECT kind, text, entities, numbers, provenance FROM cv_fact
    WHERE master_cv_id = ${masterCvId} ORDER BY id`;
  const facts: CvFactInput[] = [];
  for (const r of rows) {
    facts.push({
      kind: r.kind as string,
      text: await decodePiiText(r.text),
      entities: (r.entities as string[]) ?? [],
      numbers: (r.numbers as string[]) ?? [],
      provenance: (r.provenance as Record<string, unknown>) ?? {},
    });
  }
  return facts;
}
