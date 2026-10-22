/**
 * FTS search + shortlist + match scoring.
 * Postgres FTS (tsvector) for the first pass, optional embeddings for the
 * hybrid ranking. The shortlist itself is ordered by the deterministic match
 * score, so "top matches" means the best-fitting jobs — not the newest ones.
 */
import type { Keyword, MasterCv } from "@jh/core";
import { extractKeywords } from "@jh/cv";
import {
  currentMasterCv,
  getMatch,
  jobEmbeddingsAvailable,
  saveMatch,
  setMatchFeedback as setMatchFeedbackRow,
  type MatchFeedback,
  type MatchRow,
  type Sql,
} from "@jh/db";
import { embed, embedConfigFromEnv } from "@jh/llm";
import { scoreMatch, type MatchJobInput, type MatchScoreResult } from "./score.ts";

export * from "./insights.ts";

export interface SearchResult {
  jobId: string;
  title: string;
  company: string | null;
  location: string | null;
  seniority: string | null;
  remote: boolean | null;
  description: string | null;
  rank: number;
  /** Cosine similarity when hybrid search is active; undefined for FTS-only. */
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
  /** Injected for tests; when undefined, the query is embedded automatically if available. */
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
  // ORDER BY needs a real expression. A bare "0" is read as a column position
  // by Postgres ("ORDER BY position 0 is not in select list"), so browsing
  // without a query needs an explicit NULL.
  const orderExpr = embeddingParam
    ? `(0.3 * ${rankExpr} + 0.7 * COALESCE(${similarityExpr}, 0))`
    : ftsParam
      ? rankExpr
      : "NULL::real";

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
    ORDER BY ${orderExpr} DESC, j.first_seen_at DESC NULLS LAST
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

export interface MatchInfo {
  matchId: string;
  masterCvId: string;
  score: number;
  subscores: {
    skill: number;
    seniority: number;
    location: number;
    recency: number;
  };
  reasons: string[];
  model: string | null;
  computedAt: string;
  feedback: MatchFeedback | null;
}

export interface ShortlistItem extends SearchResult {
  coverage: MatchScoreResult["coverage"];
  match: MatchInfo;
}

export interface ShortlistOptions {
  query: string;
  /** How many items to return. */
  limit?: number;
  seniority?: string[];
  remote?: boolean;
  location?: string;
  /**
   * How many search candidates to score before picking the best ones.
   * Defaults to `limit * DEFAULT_CANDIDATE_MULTIPLIER`, capped at
   * MAX_CANDIDATE_POOL. Scoring is not free, so this stays bounded.
   */
  candidateLimit?: number;
}

/** How many items a shortlist returns when the caller does not say. */
export const DEFAULT_SHORTLIST_LIMIT = 20;
/** Score this many times as many candidates as we return. */
export const DEFAULT_CANDIDATE_MULTIPLIER = 3;
/** Upper bound for the candidate pool. */
export const MAX_CANDIDATE_POOL = 150;

/**
 * Order shortlist items by match score, descending.
 *
 * Ties fall back to the search rank (higher is better) and then to the title,
 * so repeated calls return the same order.
 */
export function compareShortlistItems(a: ShortlistItem, b: ShortlistItem): number {
  if (b.match.score !== a.match.score) return b.match.score - a.match.score;
  if (b.rank !== a.rank) return b.rank - a.rank;
  return a.title.localeCompare(b.title);
}

interface MatchJobRow extends MatchJobInput {
  keywords: Keyword[];
}

function toMatchInfo(row: MatchRow): MatchInfo {
  return {
    matchId: row.id,
    masterCvId: row.masterCvId,
    score: row.score,
    subscores: row.subscores,
    reasons: row.reasons,
    model: row.model,
    computedAt: row.computedAt,
    feedback: row.feedback,
  };
}

/** Load job + stored keywords at once; fall back to extraction if enrichment has not run. */
async function loadMatchJobs(sql: Sql, jobIds: string[]): Promise<Map<string, MatchJobRow>> {
  if (jobIds.length === 0) return new Map();
  const rows = await sql`
    SELECT j.id, j.title, j.description, j.seniority, j.remote, j.location,
           j.posted_at, j.first_seen_at,
           k.term, k.term_norm, k.weight, k.kind
    FROM job j
    LEFT JOIN job_keyword k ON k.job_id = j.id
    WHERE j.id = ANY(${jobIds}::uuid[])
    ORDER BY j.id, k.weight DESC`;

  const jobs = new Map<string, MatchJobRow>();
  for (const row of rows) {
    const id = row.id as string;
    let job = jobs.get(id);
    if (!job) {
      job = {
        id,
        title: row.title as string,
        description: row.description as string | null,
        seniority: row.seniority as string | null,
        remote: row.remote as boolean | null,
        location: row.location as string | null,
        postedAt: row.posted_at as Date | null,
        firstSeenAt: row.first_seen_at as Date | null,
        keywords: [],
      };
      jobs.set(id, job);
    }
    if (row.term && row.term_norm) {
      job.keywords.push({
        term: row.term as string,
        termNorm: row.term_norm as string,
        weight: Number(row.weight),
        kind: row.kind as Keyword["kind"],
      });
    }
  }
  for (const job of jobs.values()) {
    if (job.keywords.length === 0) {
      job.keywords = extractKeywords(job.description ?? "", { title: job.title, limit: 40 });
    }
  }
  return jobs;
}

async function scoreAndSave(
  sql: Sql,
  masterCvId: string,
  masterCv: MasterCv,
  job: MatchJobRow,
): Promise<{ match: MatchInfo; coverage: MatchScoreResult["coverage"] }> {
  const scored = scoreMatch({ masterCv, job, keywords: job.keywords });
  const row = await saveMatch(sql, {
    jobId: job.id,
    masterCvId,
    score: scored.score,
    subscores: scored.subscores,
    reasons: scored.reasons,
    model: scored.model,
  });
  return { match: toMatchInfo(row), coverage: scored.coverage };
}

/** Compute + persist the match for one job; used by feedback, apply, and tailor. */
export async function scoreMatchForJob(
  sql: Sql,
  userId: string,
  jobId: string,
): Promise<{ match: MatchInfo; coverage: MatchScoreResult["coverage"] }> {
  const master = await currentMasterCv(sql, userId);
  if (!master) throw new Error("No master CV found");
  const jobs = await loadMatchJobs(sql, [jobId]);
  const job = jobs.get(jobId);
  if (!job) throw new Error(`Job not found: ${jobId}`);
  return scoreAndSave(sql, master.id, master.data as unknown as MasterCv, job);
}

export async function setMatchFeedback(
  sql: Sql,
  userId: string,
  jobId: string,
  feedback: MatchFeedback,
): Promise<MatchInfo> {
  const { match } = await scoreMatchForJob(sql, userId, jobId);
  const updated = await setMatchFeedbackRow(sql, match.masterCvId, jobId, feedback);
  return updated ? toMatchInfo(updated) : match;
}

/** Get an existing match, or compute a new one. */
export async function ensureMatchForJob(
  sql: Sql,
  userId: string,
  jobId: string,
): Promise<MatchInfo> {
  const master = await currentMasterCv(sql, userId);
  if (!master) throw new Error("No master CV found");
  const existing = await getMatch(sql, master.id, jobId);
  if (existing) return toMatchInfo(existing);
  const scored = await scoreMatchForJob(sql, userId, jobId);
  return scored.match;
}

export async function shortlistForCv(
  sql: Sql,
  userId: string,
  options: ShortlistOptions
): Promise<ShortlistItem[]> {
  const master = await currentMasterCv(sql, userId);
  if (!master) throw new Error("No master CV found");

  const limit = options.limit ?? DEFAULT_SHORTLIST_LIMIT;
  // Score a wider pool than we return, otherwise "top N" is just the top N of
  // an arbitrary slice (e.g. the newest jobs) instead of the best matches.
  const candidateLimit =
    options.candidateLimit ??
    Math.min(limit * DEFAULT_CANDIDATE_MULTIPLIER, MAX_CANDIDATE_POOL);

  const results = await searchJobs(sql, {
    query: options.query,
    seniority: options.seniority,
    remote: options.remote,
    location: options.location,
    limit: candidateLimit,
  });
  if (results.length === 0) return [];

  const jobs = await loadMatchJobs(sql, results.map((result) => result.jobId));
  const items: ShortlistItem[] = [];
  for (const result of results) {
    const job = jobs.get(result.jobId);
    if (!job) continue;
    const scored = await scoreAndSave(
      sql,
      master.id,
      master.data as unknown as MasterCv,
      job,
    );
    if (scored.match.feedback === "dismissed") continue;
    items.push({ ...result, coverage: scored.coverage, match: scored.match });
  }
  items.sort(compareShortlistItems);
  return items.slice(0, limit);
}