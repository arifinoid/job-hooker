/**
 * Enrichment: extract keywords from job descriptions into the `job_keyword` table.
 * Deterministic and does not call an LLM; safe to run repeatedly.
 */
import type { Keyword } from "@jh/core";
import { extractKeywords } from "@jh/cv";
import { jobEmbeddingTableExists, saveJobEmbeddings, type Sql } from "@jh/db";
import { embed, embedConfigFromEnv } from "@jh/llm";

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

function embeddingText(title: string | null, description: string | null): string {
  return `${title ?? ""}\n\n${description ?? ""}`.trim().slice(0, 12_000);
}

async function embedJobs(
  sql: Sql,
  jobs: { id: unknown; title: unknown; description: unknown }[],
): Promise<number> {
  const candidates = jobs.filter(
    (job) => typeof job.description === "string" && job.description.trim().length > 0,
  );
  if (candidates.length === 0 || !(await jobEmbeddingTableExists(sql))) return 0;

  const result = await embed(
    candidates.map((job) =>
      embeddingText(job.title as string | null, job.description as string | null),
    ),
    { sql, inputType: "passage" },
  );
  if (!result.ok) return 0;

  const rows = candidates.flatMap((job, i) => {
    const vector = result.vectors[i];
    return vector
      ? [{ jobId: job.id as string, model: result.model, vector }]
      : [];
  });
  return saveJobEmbeddings(sql, rows);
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

  let jobsProcessed = 0;
  let keywordsWritten = 0;
  let jobsSkipped = 0;

  for (const job of jobs) {
    const rows = keywordRows(
      job.title as string | null,
      job.description as string | null,
    );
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

  const embeddingsWritten = await embedJobs(
    sql,
    jobs.map((job) => ({
      id: job.id,
      title: job.title,
      description: job.description,
    })),
  );

  return { jobsProcessed, keywordsWritten, jobsSkipped, embeddingsWritten };
}
