/**
 * FTS search + LLM rerank + shortlist.
 * Postgres FTS (tsvector) for first-pass, optional LLM rerank for precision.
 */
import type { Keyword } from "@jh/core";
import type { Sql } from "@jh/db";

export interface SearchResult {
  jobId: string;
  title: string;
  company: string | null;
  location: string | null;
  seniority: string | null;
  remote: boolean | null;
  description: string | null;
  rank: number;
  source: string | null;
  url: string | null;
}

export interface SearchOptions {
  query: string;
  limit?: number;
  seniority?: string[];
  remote?: boolean;
  location?: string;
}

export async function searchJobs(sql: Sql, options: SearchOptions): Promise<SearchResult[]> {
  const limit = options.limit ?? 20;
  const query = options.query.trim();
  const conditions: string[] = ["j.is_active"];
  const params: (string | number | boolean | string[])[] = [];

  // Empty query + filters should still browse (e.g. remote-only), not error.
  if (query) {
    conditions.push(`j.search @@ plainto_tsquery('english', $${params.length + 1})`);
    params.push(query);
  }

  if (options.seniority?.length) {
    conditions.push(`j.seniority = ANY($${params.length + 1})`);
    params.push(options.seniority);
  }
  if (options.remote !== undefined) {
    conditions.push(`j.remote = $${params.length + 1}`);
    params.push(options.remote);
  }
  if (options.location) {
    conditions.push(`j.location ILIKE $${params.length + 1}`);
    params.push(`%${options.location}%`);
  }

  const whereClause = conditions.join(" AND ");
  const sqlQuery = `
    SELECT j.id, j.title, j.description, j.seniority, j.remote, j.location,
           c.name AS company,
           (SELECT string_agg(DISTINCT source, ',') FROM job_source js WHERE js.job_id = j.id) AS source,
           (SELECT url FROM job_source js WHERE js.job_id = j.id ORDER BY first_seen_at LIMIT 1) AS url,
           ${query ? "ts_rank_cd(j.search, plainto_tsquery('english', $1))" : "0"} AS rank
    FROM job j
    LEFT JOIN company c ON c.id = j.company_id
    WHERE ${whereClause}
    ORDER BY rank DESC, j.first_seen_at DESC NULLS LAST
    LIMIT $${params.length + 1}
  `;
  params.push(limit);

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