/**
 * Enrichment: ekstrak keyword dari deskripsi lowongan ke tabel `job_keyword`.
 * Deterministik dan tidak memanggil LLM; aman dijalankan berulang.
 */
import type { Keyword } from "@jh/core";
import { extractKeywords } from "@jh/cv";
import type { Sql } from "@jh/db";

export interface EnrichJobsOptions {
  jobIds?: string[];
  limit?: number;
}

export interface EnrichJobsResult {
  jobsProcessed: number;
  keywordsWritten: number;
  jobsSkipped: number;
}

export interface KeywordRow {
  term: string;
  termNorm: string;
  weight: number;
  kind: Keyword["kind"];
  method: string;
}

/** Baris yang siap di-UPSERT; dipisah agar bisa dites tanpa DB. */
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

export async function enrichJobs(
  sql: Sql,
  options: EnrichJobsOptions = {},
): Promise<EnrichJobsResult> {
  const limit = options.limit ?? 100;

  const jobs = options.jobIds?.length
    ? await sql`
        SELECT id, title, description FROM job
        WHERE id = ANY(${options.jobIds}::uuid[])
        ORDER BY last_seen_at DESC`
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

  return { jobsProcessed, keywordsWritten, jobsSkipped };
}
