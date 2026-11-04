/**
 * Description backfill.
 *
 * A posting stored before its connector could read a description keeps that
 * empty row: `persistJob` fills the text when the source sends it again, but
 * re-ingesting only refreshes the first page of a board, so older rows are
 * never seen again. This walks the rows that are still empty and asks the
 * source itself — one request per posting, no search query involved.
 */
import { descriptionHash } from "@jh/core";
import type { Sql } from "@jh/db";

export interface BackfillTarget {
  jobId: string;
  source: string;
  sourceJobId: string;
  url: string;
  title: string;
}

export interface BackfillDescriptionsOptions {
  /** Only these sources; the caller passes the ones that implement describe(). */
  sources?: string[];
  limit?: number;
  /** Fetch and report, but write nothing. */
  dryRun?: boolean;
  /** Resolves a posting's text. undefined = the source has none to give. */
  describe: (target: BackfillTarget) => Promise<string | undefined>;
  onProgress?: (progress: BackfillProgress) => void;
}

export interface BackfillProgress {
  examined: number;
  filled: number;
  missing: number;
  failed: number;
}

export interface BackfillDescriptionsResult extends BackfillProgress {
  /** Postings still without a description among the sources that were walked. */
  remaining: number;
}

export async function backfillDescriptions(
  sql: Sql,
  options: BackfillDescriptionsOptions,
): Promise<BackfillDescriptionsResult> {
  const limit = Math.max(1, Math.floor(options.limit ?? 500));
  // DISTINCT ON (job id): a job merged from two boards has two job_source rows,
  // and describing it twice would only burn a request.
  const targets = options.sources
    ? await sql`
        SELECT * FROM (
          SELECT DISTINCT ON (j.id)
            j.id AS job_id, s.source, s.source_job_id, s.url, j.title, j.posted_at
          FROM job j JOIN job_source s ON s.job_id = j.id
          WHERE (j.description IS NULL OR length(btrim(j.description)) = 0)
            AND s.source = ANY(${options.sources}::text[])
          ORDER BY j.id, s.source
        ) t
        ORDER BY t.posted_at DESC NULLS LAST, t.job_id
        LIMIT ${limit}`
    : await sql`
        SELECT * FROM (
          SELECT DISTINCT ON (j.id)
            j.id AS job_id, s.source, s.source_job_id, s.url, j.title, j.posted_at
          FROM job j JOIN job_source s ON s.job_id = j.id
          WHERE (j.description IS NULL OR length(btrim(j.description)) = 0)
          ORDER BY j.id, s.source
        ) t
        ORDER BY t.posted_at DESC NULLS LAST, t.job_id
        LIMIT ${limit}`;

  const progress: BackfillProgress = { examined: 0, filled: 0, missing: 0, failed: 0 };

  for (const row of targets) {
    progress.examined++;
    const target: BackfillTarget = {
      jobId: row.job_id as string,
      source: row.source as string,
      sourceJobId: row.source_job_id as string,
      url: row.url as string,
      title: row.title as string,
    };

    let description: string | undefined;
    try {
      description = await options.describe(target);
    } catch {
      progress.failed++;
      options.onProgress?.({ ...progress });
      continue;
    }

    if (!description || description.trim().length === 0) {
      progress.missing++;
      options.onProgress?.({ ...progress });
      continue;
    }

    if (!options.dryRun) {
      await sql`
        UPDATE job SET description = ${description}, description_hash = ${descriptionHash(description)}
        WHERE id = ${target.jobId}`;
    }
    progress.filled++;
    options.onProgress?.({ ...progress });
  }

  const [count] = options.sources
    ? await sql`
        SELECT count(*)::int AS count FROM job j JOIN job_source s ON s.job_id = j.id
        WHERE (j.description IS NULL OR length(btrim(j.description)) = 0)
          AND s.source = ANY(${options.sources}::text[])`
    : await sql`
        SELECT count(*)::int AS count FROM job j
        WHERE (j.description IS NULL OR length(btrim(j.description)) = 0)`;

  return { ...progress, remaining: count!.count as number };
}
