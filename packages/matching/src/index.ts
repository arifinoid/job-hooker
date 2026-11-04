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
  /** Hosts whose postings are hidden (portals that ask for an account). */
  blockedDomains?: string[];
  /** Injected for tests; when undefined, the query is embedded automatically if available. */
  queryEmbedding?: number[] | null;
}

/**
 * Host of a job URL as SQL: scheme, credentials, port, path and a leading
 * `www.` are dropped, so the result can be compared with a stored domain.
 */
const urlHost = (column: string) =>
  `regexp_replace(lower(substring(${column} from '^[a-zA-Z][a-zA-Z0-9+.-]*://([^/:?#]+)')), '^www\\.', '')`;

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

/** Position in a relevance-ordered list: the sort value plus the row id. */
export interface SearchCursor {
  score: number;
  jobId: string;
}

/** Opaque token so clients cannot depend on the shape of the position. */
export function encodeSearchCursor(cursor: SearchCursor): string {
  return Buffer.from(
    JSON.stringify({ s: cursor.score, i: cursor.jobId }),
    "utf8",
  ).toString("base64url");
}

/** Returns null for anything that is not a cursor this module produced. */
export function decodeSearchCursor(value: string): SearchCursor | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { s, i } = parsed as { s?: unknown; i?: unknown };
  if (typeof s !== "number" || !Number.isFinite(s)) return null;
  if (typeof i !== "string" || !i) return null;
  return { score: s, jobId: i };
}

export interface SearchPage {
  items: SearchResult[];
  /** Cursor for the next page; null when this page is the last one. */
  nextCursor: string | null;
}

const DEFAULT_SEARCH_LIMIT = 20;
const MAX_SEARCH_LIMIT = 100;

/**
 * Best lexical score for this query within the same filter set.
 *
 * Cosine similarity lives on 0..1 while ts_rank_cd does not (a long description
 * scores far lower than a short snippet for the same match), so the two are only
 * comparable after dividing by the best lexical score for this query.
 *
 * `params` must hold exactly the values referenced by `whereClause`: Postgres
 * rejects a statement carrying a placeholder it never uses ("could not
 * determine data type of parameter $n"), so callers pass the array before any
 * ranking-only value (the query vector, the ceiling itself) is appended.
 */
async function maxLexicalRank(
  sql: Sql,
  whereClause: string,
  params: (string | number | boolean | string[])[],
  ftsParam: string,
): Promise<number> {
  const [row] = await sql.unsafe(
    `SELECT max(ts_rank_cd(j.search, plainto_tsquery('english', ${ftsParam}))) AS ceiling
     FROM job j WHERE ${whereClause}`,
    params,
  );
  return Number(row?.ceiling ?? 0);
}

/**
 * Share of the query's lexemes that appear in the title, on 0..1.
 *
 * `ts_rank_cd` normalises by document length, so a posting whose title is
 * exactly the query still scores ~0.37 once its description runs to 10,000
 * characters. ATS boards write long descriptions, and they were the rows that
 * vanished from the first page: greenhouse has 530 lexical matches for
 * "backend engineer" but 1 in the top 50. The title is a short document, so how
 * much of the query it covers does not depend on how long the description is.
 */
function titleCoverageExpr(queryParam: string): string {
  const titleLexemes = "tsvector_to_array(to_tsvector('english', coalesce(j.title, '')))";
  const queryLexemes = `tsvector_to_array(to_tsvector('english', ${queryParam}))`;
  return `(cardinality(ARRAY(SELECT unnest(${titleLexemes})
                                  INTERSECT SELECT unnest(${queryLexemes})))::real
           / greatest(array_length(${queryLexemes}, 1), 1))`;
}

/**
 * One page of search results, ordered by relevance.
 *
 * Keyset pagination: the position is (relevance, job id), so a page boundary
 * cannot repeat or skip a row. The relevance expression is computed per query,
 * which is why it is part of the cursor instead of a stored column.
 */
export async function searchJobsPage(
  sql: Sql,
  options: SearchOptions & { cursor?: SearchCursor },
): Promise<SearchPage> {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_SEARCH_LIMIT, 1), MAX_SEARCH_LIMIT);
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
  // A posting is hidden when any of its links points at a blocked portal, or a
  // subdomain of one. The comparison runs on the host, so a link that merely
  // mentions the portal in its path is not caught by accident.
  if (options.blockedDomains?.length) {
    const domains = addParam(options.blockedDomains.map((domain) => domain.toLowerCase()));
    conditions.push(`NOT EXISTS (
      SELECT 1 FROM job_source jsb
      WHERE jsb.job_id = j.id
        AND EXISTS (
          SELECT 1 FROM unnest(${domains}::text[]) AS blocked(domain)
          WHERE ${urlHost("jsb.url")} = blocked.domain
             OR ${urlHost("jsb.url")} LIKE '%.' || blocked.domain
        )
    )`);
  }

  const queryEmbedding = await resolveQueryEmbedding(sql, query, options.queryEmbedding);

  const rankExpr = ftsParam
    ? `ts_rank_cd(j.search, plainto_tsquery('english', ${ftsParam}))`
    : "0";

  // ts_rank_cd and cosine similarity do not share a scale: a long job
  // description scores ~0.02 lexically while cosine sits around 0.5. Adding them
  // raw made the ordering measure "has an embedding" instead of relevance — a
  // posting without a vector scored 0.006 against 0.3 for one with a vector, so
  // every row that had not been enriched yet was invisible. Normalising the
  // lexical side by the best match for this query puts both on 0..1, and the
  // similarity term falls back to the lexical score instead of zero.
  //
  // The ceiling is measured before the query vector joins `params`, so its
  // statement only carries placeholders its own WHERE clause references.
  const rankCeiling = ftsParam
    ? await maxLexicalRank(sql, conditions.join(" AND "), params, ftsParam)
    : 0;

  const embeddingParam =
    queryEmbedding && queryEmbedding.length > 0
      ? addParam(`[${queryEmbedding.join(",")}]`)
      : null;

  const rankNorm =
    ftsParam && rankCeiling > 0
      ? `(${rankExpr} / ${addParam(rankCeiling)})`
      : rankExpr;

  // Half the lexical relevance is how well the whole document matches, half is
  // how much of the query the title covers. Without the second half the
  // ordering follows description length: measured over five queries, the ATS
  // boards (greenhouse + ashby, 64% of the corpus) held 15.8 of the top 50;
  // with it they hold 26.0, and rows without an embedding 22.4 of 50 — the same
  // share they have in the corpus, instead of 6.4.
  const lexicalExpr = ftsParam
    ? `(0.5 * ${rankNorm} + 0.5 * ${titleCoverageExpr(ftsParam)})`
    : rankExpr;

  const similarityExpr = embeddingParam
    ? `(1 - (e.vector <=> ${embeddingParam}::vector))`
    : "NULL::real";
  // ORDER BY needs a real expression. A bare "0" is read as a column position
  // by Postgres ("ORDER BY position 0 is not in select list"), so browsing
  // without a query needs an explicit NULL.
  const orderExpr = embeddingParam
    ? `(0.3 * ${lexicalExpr} + 0.7 * COALESCE(${similarityExpr}, ${lexicalExpr}))`
    : ftsParam
      ? lexicalExpr
      : "NULL::real";

  // A NULL relevance (browsing with no query and no embeddings) sorts as 0, so
  // the row comparison used by the cursor stays well-defined.
  const sortExpr = `COALESCE(${orderExpr}, 0)`;
  if (options.cursor) {
    const score = addParam(options.cursor.score);
    const id = addParam(options.cursor.jobId);
    conditions.push(`(${sortExpr}, j.id) < (${score}::real, ${id}::uuid)`);
  }

  const whereClause = conditions.join(" AND ");
  // One extra row tells us whether another page exists.
  const sqlQuery = `
    SELECT j.id, j.title, j.description, j.seniority, j.remote, j.location,
           c.name AS company,
           (SELECT string_agg(DISTINCT source, ',') FROM job_source js WHERE js.job_id = j.id) AS source,
           (SELECT url FROM job_source js WHERE js.job_id = j.id ORDER BY first_seen_at LIMIT 1) AS url,
           ${rankExpr} AS rank,
           ${similarityExpr} AS similarity,
           ${sortExpr} AS sort_score
    FROM job j
    LEFT JOIN company c ON c.id = j.company_id
    ${embeddingParam ? "LEFT JOIN job_embedding e ON e.job_id = j.id" : ""}
    WHERE ${whereClause}
    ORDER BY ${sortExpr} DESC, j.id DESC
    LIMIT ${addParam(limit + 1)}
  `;

  const rows = await sql.unsafe(sqlQuery, params);
  const items = rows.slice(0, limit).map((r) => ({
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

  const last = rows[limit - 1];
  const nextCursor =
    rows.length > limit && last
      ? encodeSearchCursor({ score: Number(last.sort_score), jobId: last.id as string })
      : null;

  return { items, nextCursor };
}

/** First page as a plain array, for callers that do not paginate. */
export async function searchJobs(sql: Sql, options: SearchOptions): Promise<SearchResult[]> {
  const page = await searchJobsPage(sql, options);
  return page.items;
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
  /** Hosts whose postings are hidden (portals that ask for an account). */
  blockedDomains?: string[];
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
/** Everything the shortlist ordering depends on; the cursor stores exactly this. */
export interface ShortlistSortKey {
  score: number;
  rank: number;
  title: string;
  jobId: string;
}

/** Total order: score, then search rank, then title, then id (never ties). */
export function compareShortlistKeys(a: ShortlistSortKey, b: ShortlistSortKey): number {
  if (b.score !== a.score) return b.score - a.score;
  if (b.rank !== a.rank) return b.rank - a.rank;
  const byTitle = a.title.localeCompare(b.title);
  if (byTitle !== 0) return byTitle;
  return a.jobId.localeCompare(b.jobId);
}

export function shortlistSortKey(item: ShortlistItem): ShortlistSortKey {
  return {
    score: item.match.score,
    rank: item.rank,
    title: item.title,
    jobId: item.jobId,
  };
}

export function compareShortlistItems(a: ShortlistItem, b: ShortlistItem): number {
  return compareShortlistKeys(shortlistSortKey(a), shortlistSortKey(b));
}

export interface ShortlistPage {
  items: ShortlistItem[];
  /** Cursor for the next page; null when this page is the last one. */
  nextCursor: string | null;
}

/** Opaque token so clients cannot depend on the shape of the position. */
export function encodeShortlistCursor(key: ShortlistSortKey): string {
  return Buffer.from(
    JSON.stringify({ s: key.score, r: key.rank, t: key.title, i: key.jobId }),
    "utf8",
  ).toString("base64url");
}

/** Returns null for anything that is not a cursor this module produced. */
export function decodeShortlistCursor(value: string): ShortlistSortKey | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { s, r, t, i } = parsed as { s?: unknown; r?: unknown; t?: unknown; i?: unknown };
  if (typeof s !== "number" || !Number.isFinite(s)) return null;
  if (typeof r !== "number" || !Number.isFinite(r)) return null;
  if (typeof t !== "string") return null;
  if (typeof i !== "string" || !i) return null;
  return { score: s, rank: r, title: t, jobId: i };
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

/** Score every candidate, drop the dismissed ones, and sort by match score. */
async function scoreShortlistCandidates(
  sql: Sql,
  masterId: string,
  masterData: unknown,
  results: SearchResult[],
): Promise<ShortlistItem[]> {
  const jobs = await loadMatchJobs(sql, results.map((result) => result.jobId));
  const items: ShortlistItem[] = [];
  for (const result of results) {
    const job = jobs.get(result.jobId);
    if (!job) continue;
    const scored = await scoreAndSave(sql, masterId, masterData as MasterCv, job);
    if (scored.match.feedback === "dismissed") continue;
    items.push({ ...result, coverage: scored.coverage, match: scored.match });
  }
  items.sort(compareShortlistItems);
  return items;
}

/** Upper bound for one shortlist page. */
export const MAX_SHORTLIST_PAGE = 50;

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
    blockedDomains: options.blockedDomains,
    limit: candidateLimit,
  });
  if (results.length === 0) return [];

  const items = await scoreShortlistCandidates(sql, master.id, master.data, results);
  return items.slice(0, limit);
}

/**
 * One page of the shortlist.
 *
 * The match score is computed, not stored in the job row, so the cursor carries
 * the whole sort key (score, rank, title, id). The candidate pool is fixed at
 * MAX_CANDIDATE_POOL regardless of the page size: a pool that shrank with the
 * page size would make page 2 a different candidate set than page 1.
 */
export async function shortlistPageForCv(
  sql: Sql,
  userId: string,
  options: ShortlistOptions & { cursor?: ShortlistSortKey }
): Promise<ShortlistPage> {
  const master = await currentMasterCv(sql, userId);
  if (!master) throw new Error("No master CV found");

  const limit = Math.min(Math.max(options.limit ?? DEFAULT_SHORTLIST_LIMIT, 1), MAX_SHORTLIST_PAGE);
  const candidateLimit = options.candidateLimit ?? MAX_CANDIDATE_POOL;

  const results = await searchJobs(sql, {
    query: options.query,
    seniority: options.seniority,
    remote: options.remote,
    location: options.location,
    blockedDomains: options.blockedDomains,
    limit: candidateLimit,
  });
  if (results.length === 0) return { items: [], nextCursor: null };

  const items = await scoreShortlistCandidates(sql, master.id, master.data, results);

  const cursor = options.cursor;
  const remaining = cursor
    ? items.filter((item) => compareShortlistKeys(shortlistSortKey(item), cursor) > 0)
    : items;
  const page = remaining.slice(0, limit);
  const last = page[page.length - 1];

  return {
    items: page,
    nextCursor:
      remaining.length > limit && last
        ? encodeShortlistCursor(shortlistSortKey(last))
        : null,
  };
}