/**
 * Persistence for deterministic CV↔job match scores.
 * `match` is unique per (job_id, master_cv_id); recomputing preserves feedback.
 */
import type { Sql } from "postgres";

type JsonInput = Parameters<Sql["json"]>[0];

export type MatchFeedback = "shortlisted" | "saved" | "dismissed" | "applied";

export interface MatchSubscores {
  skill: number;
  seniority: number;
  location: number;
  recency: number;
}

export interface MatchRow {
  id: string;
  jobId: string;
  masterCvId: string;
  score: number;
  subscores: MatchSubscores;
  reasons: string[];
  model: string | null;
  computedAt: string;
  feedback: MatchFeedback | null;
}

export interface SaveMatchInput {
  jobId: string;
  masterCvId: string;
  score: number;
  subscores: MatchSubscores;
  reasons: string[];
  model: string;
  feedback?: MatchFeedback | null;
}

function mapMatch(row: Record<string, unknown>): MatchRow {
  return {
    id: row.id as string,
    jobId: row.job_id as string,
    masterCvId: row.master_cv_id as string,
    score: Number(row.score),
    subscores: (typeof row.subscores === "string"
      ? JSON.parse(row.subscores)
      : row.subscores) as MatchSubscores,
    reasons: (typeof row.reasons === "string" ? JSON.parse(row.reasons) : row.reasons) as string[],
    model: (row.model as string | null) ?? null,
    computedAt: (row.computed_at as Date).toISOString(),
    feedback: (row.feedback as MatchFeedback | null) ?? null,
  };
}

export async function saveMatch(sql: Sql, input: SaveMatchInput): Promise<MatchRow> {
  const rows = await sql`
    INSERT INTO match (job_id, master_cv_id, score, subscores, reasons, model, feedback)
    VALUES (${input.jobId}, ${input.masterCvId}, ${input.score},
            ${sql.json(input.subscores as unknown as JsonInput)}, ${sql.json(input.reasons as unknown as JsonInput)},
            ${input.model}, ${input.feedback ?? null})
    ON CONFLICT (job_id, master_cv_id) DO UPDATE SET
      score = EXCLUDED.score,
      subscores = EXCLUDED.subscores,
      reasons = EXCLUDED.reasons,
      model = EXCLUDED.model,
      computed_at = now(),
      feedback = COALESCE(EXCLUDED.feedback, match.feedback)
    RETURNING id, job_id, master_cv_id, score, subscores, reasons, model, computed_at, feedback`;
  return mapMatch(rows[0]!);
}

export async function getMatch(
  sql: Sql,
  masterCvId: string,
  jobId: string,
): Promise<MatchRow | null> {
  const rows = await sql`
    SELECT id, job_id, master_cv_id, score, subscores, reasons, model, computed_at, feedback
    FROM match
    WHERE master_cv_id = ${masterCvId} AND job_id = ${jobId}
    LIMIT 1`;
  return rows.length > 0 ? mapMatch(rows[0]!) : null;
}

export async function getMatchesForJobs(
  sql: Sql,
  masterCvId: string,
  jobIds: string[],
): Promise<MatchRow[]> {
  if (jobIds.length === 0) return [];
  const rows = await sql`
    SELECT id, job_id, master_cv_id, score, subscores, reasons, model, computed_at, feedback
    FROM match
    WHERE master_cv_id = ${masterCvId} AND job_id = ANY(${jobIds}::uuid[])`;
  return rows.map(mapMatch);
}

export async function setMatchFeedback(
  sql: Sql,
  masterCvId: string,
  jobId: string,
  feedback: MatchFeedback,
): Promise<MatchRow | null> {
  const rows = await sql`
    UPDATE match SET feedback = ${feedback}
    WHERE master_cv_id = ${masterCvId} AND job_id = ${jobId}
    RETURNING id, job_id, master_cv_id, score, subscores, reasons, model, computed_at, feedback`;
  return rows.length > 0 ? mapMatch(rows[0]!) : null;
}
