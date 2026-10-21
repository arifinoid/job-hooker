/**
 * FTS search + LLM rerank + shortlist.
 * Postgres FTS (tsvector) for first-pass, optional LLM rerank for precision.
 */
import type { Keyword } from "@jh/core";
import { jobEmbeddingsAvailable, type Sql } from "@jh/db";
import { embed, embedConfigFromEnv } from "@jh/llm";

export interface SearchResult {
  jobId: string;
  title: string;
  company: string | null;
  location: string | null;
  seniority: string | null;
  remote: boolean | null;
  description: string | null;
  rank: number;
  /** Cosine similarity bila hybrid search aktif; undefined saat FTS-only. */
  similarity?: number;
  source: string | null;
  url: string | null;
}

export interface SearchOptions {
  query: string;
  limit?: number;
  seniority?: string[];
  remote?: boolean;
  location?: string;
  /** Disuntik untuk test; bila undefined, query di-embed otomatis bila tersedia. */
  queryEmbedding?: number[] | null;
}

async function resolveQueryEmbedding(
  sql: Sql,
  query: string,
  provided: number[] | null | undefined,
): Promise<number[] | null> {
  if (provided !== undefined) return provided;
  if (!query) return null;
  const config = embedConfigFromEnv();
  if (config.enabled === false || !config.apiKey) return null;
  if (!(await jobEmbeddingsAvailable(sql))) return null;
  try {
    const result = await embed([query], { sql, inputType: "query" });
    return result.ok ? (result.vectors[0] ?? null) : null;
  } catch {
    return null;
  }
}

export async function searchJobs(sql: Sql, options: SearchOptions): Promise<SearchResult[]> {
  const limit = options.limit ?? 20;
  const query = options.query.trim();
  const conditions: string[] = ["j.is_active"];
  const params: (string | number | boolean | string[])[] = [];
  const addParam = (value: string | number | boolean | string[]): string => {
    params.push(value);
    return `$${params.length}`;
  };

  // Empty query + filters should still browse (e.g. remote-only), not error.
  let ftsParam: string | null = null;
  if (query) {
    ftsParam = addParam(query);
    conditions.push(`j.search @@ plainto_tsquery('english', ${ftsParam})`);
  }

  if (options.seniority?.length) {
    conditions.push(`j.seniority = ANY(${addParam(options.seniority)})`);
  }
  if (options.remote !== undefined) {
    conditions.push(`j.remote = ${addParam(options.remote)}`);
  }
  if (options.location) {
    conditions.push(`j.location ILIKE ${addParam(`%${options.location}%`)}`);
  }

  const queryEmbedding = await resolveQueryEmbedding(sql, query, options.queryEmbedding);
  const embeddingParam =
    queryEmbedding && queryEmbedding.length > 0
      ? addParam(`[${queryEmbedding.join(",")}]`)
      : null;

  const rankExpr = ftsParam
    ? `ts_rank_cd(j.search, plainto_tsquery('english', ${ftsParam}))`
    : "0";
  const similarityExpr = embeddingParam
    ? `(1 - (e.vector <=> ${embeddingParam}::vector))`
    : "NULL::real";
  const scoreExpr = embeddingParam
    ? `(0.3 * ${rankExpr} + 0.7 * COALESCE(${similarityExpr}, 0))`
    : rankExpr;

  const whereClause = conditions.join(" AND ");
  const sqlQuery = `
    SELECT j.id, j.title, j.description, j.seniority, j.remote, j.location,
           c.name AS company,
           (SELECT string_agg(DISTINCT source, ',') FROM job_source js WHERE js.job_id = j.id) AS source,
           (SELECT url FROM job_source js WHERE js.job_id = j.id ORDER BY first_seen_at LIMIT 1) AS url,
           ${rankExpr} AS rank,
           ${similarityExpr} AS similarity
    FROM job j
    LEFT JOIN company c ON c.id = j.company_id
    ${embeddingParam ? "LEFT JOIN job_embedding e ON e.job_id = j.id" : ""}
    WHERE ${whereClause}
    ORDER BY ${scoreExpr} DESC, j.first_seen_at DESC NULLS LAST
    LIMIT ${addParam(limit)}
  `;

  const rows = await sql.unsafe(sqlQuery, params);
  return rows.map((r) => ({
    jobId: r.id as string,
    title: r.title as string,
    company: r.company as string | null,
    location: r.location as string | null,
    seniority: r.seniority as string | null,
    remote: r.remote as boolean | null,
    description: r.description as string | null,
    rank: Number(r.rank),
    similarity: r.similarity === null || r.similarity === undefined ? undefined : Number(r.similarity),
    source: r.source as string | null,
    url: r.url as string | null,
  }));
}

export interface ShortlistItem extends SearchResult {
  coverage?: {
    score: number;
    mustHaveScore: number;
    items: { term: string; bucket: string; weight: number }[];
  };
  matchId?: string;
}

export async function shortlistForCv(
  sql: Sql,
  userId: string,
  options: { query: string; limit?: number; seniority?: string[]; remote?: boolean }
): Promise<ShortlistItem[]> {
  const { currentMasterCv, factsForMasterCv } = await import("@jh/db");
  const { buildCoverageReport } = await import("@jh/cv");
  const { extractKeywords } = await import("@jh/cv");

  const master = await currentMasterCv(sql, userId);
  if (!master) throw new Error("No master CV found");

  const facts = await factsForMasterCv(sql, master.id);
  const results = await searchJobs(sql, { ...options, limit: options.limit ?? 50 });

  // Build keywords from master CV for coverage calculation
  const cvSkills = master.data.skills ?? [];
  const cvExperience = master.data.experience?.flatMap((e) => e.bullets) ?? [];
  const cvText = [...cvSkills, ...cvExperience].join(" ");

  const keywords = extractKeywords(cvText, { title: "", limit: 40 });

  return results.map((job) => {
    const jobKeywords = extractKeywords(job.description ?? "", { title: job.title, limit: 40 });
    const coverage = buildCoverageReport(master.data as any, jobKeywords);
    return { ...job, coverage };
  }).slice(0, options.limit ?? 20);
}