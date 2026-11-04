/**
 * Enrichment: extract keywords from job descriptions into the `job_keyword` table.
 * Deterministic and does not call an LLM; safe to run repeatedly.
 */
import type { Keyword } from "@jh/core";
import { extractKeywords } from "@jh/cv";
import { jobEmbeddingTableExists, saveJobEmbeddings, type Sql } from "@jh/db";
import { embed, embedConfigFromEnv, type EmbedResult } from "@jh/llm";

export interface EnrichJobsOptions {
  jobIds?: string[];
  limit?: number;
}

export interface EnrichJobsResult {
  jobsProcessed: number;
  keywordsWritten: number;
  jobsSkipped: number;
  embeddingsWritten: number;
}

export interface KeywordRow {
  term: string;
  termNorm: string;
  weight: number;
  kind: Keyword["kind"];
  method: string;
}

/** Rows ready to be UPSERTed; split out so they can be tested without a DB. */
export function keywordRows(
  title: string | null,
  description: string | null,
): KeywordRow[] {
  if (!description || description.trim().length === 0) return [];

  return extractKeywords(description, { title: title ?? "", limit: 40 }).map((keyword) => ({
    term: keyword.term,
    termNorm: keyword.termNorm,
    weight: keyword.weight,
    kind: keyword.kind,
    method: "keyword-extractor",
  }));
}

/** Characters of description handed to the embedding model. */
const EMBED_TEXT_CHARS = 2_000;

/**
 * Text handed to the embedding model: the whole title plus the opening of the
 * description.
 *
 * The first paragraphs name the role and the stack; the rest is benefits, legal
 * boilerplate and "about us" copy. Embedding up to 12,000 characters let that
 * filler dominate the vector, so two different backend roles at the same
 * company landed almost on top of each other — and it burned the provider's
 * per-minute token budget. The title is kept intact: it is the strongest signal
 * and it must never be cut by the description's budget.
 */
export function embeddingText(title: string | null, description: string | null): string {
  return `${title ?? ""}\n\n${(description ?? "").slice(0, EMBED_TEXT_CHARS)}`.trim();
}

/**
 * One request per chunk: the embedding provider counts tokens per request and
 * per minute, so a 100-posting request is rejected whole — losing the vectors
 * of the postings that would have fit.
 */
const EMBED_CHUNK = 16;
const EMBED_RETRY_DELAY_MS = 60_000;
const EMBED_RETRIES = 2;

function isRateLimited(result: EmbedResult): boolean {
  return !result.ok && result.reason === "http_error" && /\b429\b/.test(result.detail);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function embedJobs(
  sql: Sql,
  jobs: { id: unknown; title: unknown; description: unknown }[],
): Promise<number> {
  const candidates = jobs.filter(
    (job) => typeof job.description === "string" && job.description.trim().length > 0,
  );
  if (candidates.length === 0 || !(await jobEmbeddingTableExists(sql))) return 0;

  let written = 0;
  for (let start = 0; start < candidates.length; start += EMBED_CHUNK) {
    const chunk = candidates.slice(start, start + EMBED_CHUNK);
    const texts = chunk.map((job) =>
      embeddingText(job.title as string | null, job.description as string | null),
    );

    let result = await embed(texts, { sql, inputType: "passage" });
    // The limit resets per minute, so waiting is the only way through it.
    for (let attempt = 0; isRateLimited(result) && attempt < EMBED_RETRIES; attempt++) {
      await sleep(EMBED_RETRY_DELAY_MS);
      result = await embed(texts, { sql, inputType: "passage" });
    }
    if (!result.ok) continue;

    const rows = chunk.flatMap((job, i) => {
      const vector = result.vectors[i];
      return vector
        ? [{ jobId: job.id as string, model: result.model, vector }]
        : [];
    });
    written += await saveJobEmbeddings(sql, rows);
  }
  return written;
}

export interface EnrichableJob {
  id: string;
  title: string | null;
  description: string | null;
}

/** Narrow a query row to what the keyword extractor needs. */
function asEnrichable(row: { id?: unknown; title?: unknown; description?: unknown }): EnrichableJob {
  return {
    id: row.id as string,
    title: (row.title as string | null) ?? null,
    description: (row.description as string | null) ?? null,
  };
}

/** Write keywords and embeddings for a batch of rows; shared by both entry points. */
async function enrichBatch(sql: Sql, jobs: EnrichableJob[]): Promise<EnrichJobsResult> {
  let jobsProcessed = 0;
  let keywordsWritten = 0;
  let jobsSkipped = 0;

  for (const job of jobs) {
    const rows = keywordRows(job.title, job.description);
    if (rows.length === 0) {
      jobsSkipped++;
      continue;
    }

    await sql.begin(async (tx) => {
      await tx`DELETE FROM job_keyword WHERE job_id = ${job.id}`;
      for (const row of rows) {
        await tx`
          INSERT INTO job_keyword (job_id, term, term_norm, weight, kind, method)
          VALUES (${job.id}, ${row.term}, ${row.termNorm}, ${row.weight}, ${row.kind}, ${row.method})
          ON CONFLICT (job_id, term_norm) DO UPDATE SET
            term = EXCLUDED.term,
            weight = EXCLUDED.weight,
            kind = EXCLUDED.kind,
            method = EXCLUDED.method`;
      }
    });

    jobsProcessed++;
    keywordsWritten += rows.length;
  }

  const embeddingsWritten = await embedJobs(sql, jobs);

  return { jobsProcessed, keywordsWritten, jobsSkipped, embeddingsWritten };
}

export async function enrichJobs(
  sql: Sql,
  options: EnrichJobsOptions = {},
): Promise<EnrichJobsResult> {
  const limit = options.limit ?? 100;
  const embedConfig = embedConfigFromEnv();
  const embeddingBackfill =
    embedConfig.enabled !== false &&
    Boolean(embedConfig.apiKey) &&
    (await jobEmbeddingTableExists(sql));

  const jobs = options.jobIds?.length
    ? await sql`
        SELECT id, title, description FROM job
        WHERE id = ANY(${options.jobIds}::uuid[])
        ORDER BY last_seen_at DESC`
    : embeddingBackfill
      ? await sql`
          SELECT j.id, j.title, j.description FROM job j
          WHERE j.description IS NOT NULL
            AND length(j.description) > 0
            AND (
              NOT EXISTS (SELECT 1 FROM job_keyword k WHERE k.job_id = j.id)
              OR NOT EXISTS (SELECT 1 FROM job_embedding e WHERE e.job_id = j.id)
            )
          ORDER BY j.last_seen_at DESC
          LIMIT ${limit}`
      : await sql`
          SELECT j.id, j.title, j.description FROM job j
          WHERE j.description IS NOT NULL
            AND length(j.description) > 0
            AND NOT EXISTS (SELECT 1 FROM job_keyword k WHERE k.job_id = j.id)
          ORDER BY j.last_seen_at DESC
          LIMIT ${limit}`;

  return enrichBatch(sql, jobs.map(asEnrichable));
}

/** Where a drain pass resumes: the `(last_seen_at, id)` of the last row it read. */
export interface EnrichCursor {
  lastSeenAt: string;
  id: string;
}

/**
 * Fresh-pass cursor: newer than any real row, so the first
 * `(last_seen_at, id) < cursor` comparison includes everything.
 */
const CURSOR_START: EnrichCursor = {
  // Keep the `Z` form: postgres.js turns a date-looking string into a Date, and
  // `+00` without minutes parses as an invalid one.
  lastSeenAt: "9999-12-31T23:59:59.999Z",
  id: "ffffffff-ffff-ffff-ffff-ffffffffffff",
};

export interface DrainEnrichmentOptions {
  batchSize?: number;
  /** Stop after roughly this many jobs; a pass always finishes its last batch. */
  maxJobs?: number;
  onBatch?: (progress: DrainEnrichmentProgress) => void;
}

export interface DrainEnrichmentProgress extends EnrichJobsResult {
  batch: number;
}

export interface DrainEnrichmentResult extends EnrichJobsResult {
  batches: number;
  /**
   * Postings still queued after the pass. Non-zero after a `maxJobs` stop, and
   * also when the embedding provider refused a chunk — re-running picks them up.
   */
  remaining: number;
}

/** How many postings still need work; the same predicate the drain pages over. */
async function countQueued(sql: Sql, embeddingBackfill: boolean): Promise<number> {
  const rows = embeddingBackfill
    ? await sql`
        SELECT count(*)::int AS count FROM job j
        WHERE j.description IS NOT NULL
          AND length(j.description) > 0
          AND (
            NOT EXISTS (SELECT 1 FROM job_keyword k WHERE k.job_id = j.id)
            OR NOT EXISTS (SELECT 1 FROM job_embedding e WHERE e.job_id = j.id)
          )`
    : await sql`
        SELECT count(*)::int AS count FROM job j
        WHERE j.description IS NOT NULL
          AND length(j.description) > 0
          AND NOT EXISTS (SELECT 1 FROM job_keyword k WHERE k.job_id = j.id)`;
  return rows[0]!.count as number;
}

/**
 * Work through the whole enrichment backlog instead of the newest `limit` rows.
 *
 * Pages by `(last_seen_at, id)` rather than offset: rows leave the queue as they
 * are enriched, so an offset would skip jobs, and a job whose description yields
 * no keywords would otherwise sit at the head of every batch forever.
 */
export async function drainEnrichment(
  sql: Sql,
  options: DrainEnrichmentOptions = {},
): Promise<DrainEnrichmentResult> {
  const batchSize = Math.max(1, Math.floor(options.batchSize ?? 100));
  const maxJobs = options.maxJobs ?? Number.POSITIVE_INFINITY;
  const embedConfig = embedConfigFromEnv();
  const embeddingBackfill =
    embedConfig.enabled !== false &&
    Boolean(embedConfig.apiKey) &&
    (await jobEmbeddingTableExists(sql));

  let cursor = CURSOR_START;
  let batches = 0;
  const totals = { jobsProcessed: 0, keywordsWritten: 0, jobsSkipped: 0, embeddingsWritten: 0 };

  while (totals.jobsProcessed + totals.jobsSkipped < maxJobs) {
    const rows = embeddingBackfill
      ? await sql`
          SELECT j.id, j.title, j.description, j.last_seen_at FROM job j
          WHERE j.description IS NOT NULL
            AND length(j.description) > 0
            AND (
              NOT EXISTS (SELECT 1 FROM job_keyword k WHERE k.job_id = j.id)
              OR NOT EXISTS (SELECT 1 FROM job_embedding e WHERE e.job_id = j.id)
            )
            AND (j.last_seen_at, j.id) < (${cursor.lastSeenAt}::timestamptz, ${cursor.id}::uuid)
          ORDER BY j.last_seen_at DESC, j.id DESC
          LIMIT ${batchSize}`
      : await sql`
          SELECT j.id, j.title, j.description, j.last_seen_at FROM job j
          WHERE j.description IS NOT NULL
            AND length(j.description) > 0
            AND NOT EXISTS (SELECT 1 FROM job_keyword k WHERE k.job_id = j.id)
            AND (j.last_seen_at, j.id) < (${cursor.lastSeenAt}::timestamptz, ${cursor.id}::uuid)
          ORDER BY j.last_seen_at DESC, j.id DESC
          LIMIT ${batchSize}`;

    if (rows.length === 0) break;

    const result = await enrichBatch(sql, rows.map(asEnrichable));
    totals.jobsProcessed += result.jobsProcessed;
    totals.keywordsWritten += result.keywordsWritten;
    totals.jobsSkipped += result.jobsSkipped;
    totals.embeddingsWritten += result.embeddingsWritten;
    batches++;

    const last = rows[rows.length - 1]!;
    cursor = {
      lastSeenAt: new Date(last.last_seen_at as string | Date).toISOString(),
      id: last.id as string,
    };

    options.onBatch?.({ batch: batches, ...result });

    if (rows.length < batchSize) break;
  }

  return { ...totals, batches, remaining: await countQueued(sql, embeddingBackfill) };
}
