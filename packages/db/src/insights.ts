/**
 * Repository for the matching insights (JH-053).
 *
 * The insights are computed from the tracking data that already exists:
 * every application carries the match score it was created with, and every
 * outcome event tells us how the employer answered. Nothing here aggregates
 * on its own — the bucketing and the rates live in `@jh/matching`, so the
 * same numbers can be produced from a plain row list in a test.
 */
import type { Sql } from "postgres";
import type { MatchSubscores } from "./match.ts";

/** One application with the match score and the outcome events behind it. */
export interface ApplicationOutcomeRow {
  applicationId: string;
  jobId: string;
  status: string;
  channel: string | null;
  appliedAt: string | null;
  updatedAt: string;
  /** The score the application was created with; null when it was never scored. */
  score: number | null;
  subscores: MatchSubscores | null;
  jobTitle: string;
  company: string | null;
  location: string | null;
  remote: boolean | null;
  seniority: string | null;
  /** Every outcome event of the application, oldest first. */
  outcomeKinds: string[];
}

export interface ApplicationOutcomeOptions {
  /** Restrict to the applications of one user (through their master CV). */
  userId?: string;
  /** Only applications updated at or after this timestamp. */
  since?: string;
}

function parseSubscores(value: unknown): MatchSubscores | null {
  if (!value) return null;
  const parsed = typeof value === "string" ? JSON.parse(value) : value;
  if (!parsed || typeof parsed !== "object") return null;
  return parsed as MatchSubscores;
}

function parseKinds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((kind): kind is string => typeof kind === "string");
}

/**
 * List the applications that carry enough data to be scored by the insights.
 *
 * The user filter goes through `master_cv`, because that is the only link from
 * an application back to a person: `application` itself is scoped by the job
 * it belongs to. The master CV is reached through the match the application
 * was created with, or — for an application recorded without a match — through
 * the tailored CV it points at.
 */
export async function listApplicationOutcomes(
  sql: Sql,
  options: ApplicationOutcomeOptions = {},
): Promise<ApplicationOutcomeRow[]> {
  const userId = options.userId ?? null;
  const since = options.since ?? null;
  const rows = await sql`
    SELECT a.id AS application_id, a.job_id, a.status, a.channel, a.applied_at, a.updated_at,
           m.score, m.subscores,
           j.title AS job_title, c.name AS company, j.location, j.remote, j.seniority,
           COALESCE((SELECT array_agg(oe.kind ORDER BY oe.at)
                     FROM outcome_event oe WHERE oe.application_id = a.id), '{}') AS outcome_kinds
    FROM application a
    JOIN job j ON j.id = a.job_id
    LEFT JOIN company c ON c.id = j.company_id
    LEFT JOIN match m ON m.id = a.match_id
    LEFT JOIN master_cv mc ON mc.id = COALESCE(
      m.master_cv_id,
      (SELECT cv.master_cv_id FROM cv_variant cv WHERE cv.id = a.cv_variant_id))
    WHERE (${userId}::uuid IS NULL OR mc.user_id = ${userId}::uuid)
      AND (${since}::timestamptz IS NULL OR a.updated_at >= ${since}::timestamptz)
    ORDER BY a.updated_at DESC`;

  return rows.map((row) => ({
    applicationId: row.application_id as string,
    jobId: row.job_id as string,
    status: row.status as string,
    channel: (row.channel as string | null) ?? null,
    appliedAt: row.applied_at ? (row.applied_at as Date).toISOString() : null,
    updatedAt: (row.updated_at as Date).toISOString(),
    score: row.score === null || row.score === undefined ? null : Number(row.score),
    subscores: parseSubscores(row.subscores),
    jobTitle: row.job_title as string,
    company: (row.company as string | null) ?? null,
    location: (row.location as string | null) ?? null,
    remote: row.remote === null || row.remote === undefined ? null : Boolean(row.remote),
    seniority: (row.seniority as string | null) ?? null,
    outcomeKinds: parseKinds(row.outcome_kinds),
  }));
}

/**
 * The keywords of every given posting, keyed by job id.
 *
 * Only the terms that can be scored are kept: a keyword with a weight of
 * zero says nothing about a posting.
 */
export async function listJobKeywords(
  sql: Sql,
  jobIds: string[],
): Promise<Map<string, string[]>> {
  const keywords = new Map<string, string[]>();
  if (jobIds.length === 0) return keywords;
  const rows = await sql`
    SELECT job_id, term FROM job_keyword
    WHERE job_id = ANY(${jobIds}::uuid[]) AND weight > 0
    ORDER BY job_id, weight DESC`;
  for (const row of rows) {
    const jobId = row.job_id as string;
    const list = keywords.get(jobId) ?? [];
    const term = (row.term as string).trim();
    if (term && !list.includes(term)) list.push(term);
    keywords.set(jobId, list);
  }
  return keywords;
}
