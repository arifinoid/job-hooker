/**
 * Repository for the apply runner (JH-052).
 *
 * Two things live here:
 *  - the lookup of the postings a bulk run may apply to (title, company and
 *    the URL of the first source that saw the posting);
 *  - the preparation record of a filled-but-not-submitted form.
 */
import type { Sql } from "postgres";

type JsonInput = Parameters<Sql["json"]>[0];

/** A posting the apply runner can work with. */
export interface ApplyTargetRow {
  id: string;
  title: string;
  company: string | null;
  /** The URL of the first source that saw the posting. */
  url: string | null;
}

/** The postings of a bulk run, keyed by job id. */
export async function findApplyTargets(
  sql: Sql,
  jobIds: string[],
): Promise<Map<string, ApplyTargetRow>> {
  const targets = new Map<string, ApplyTargetRow>();
  if (jobIds.length === 0) return targets;
  const rows = await sql`
    SELECT j.id, j.title, c.name AS company,
           (SELECT url FROM job_source js WHERE js.job_id = j.id ORDER BY first_seen_at LIMIT 1) AS url
    FROM job j LEFT JOIN company c ON c.id = j.company_id
    WHERE j.id = ANY(${jobIds}::uuid[])`;
  for (const row of rows) {
    targets.set(row.id as string, {
      id: row.id as string,
      title: row.title as string,
      company: (row.company as string | null) ?? null,
      url: (row.url as string | null) ?? null,
    });
  }
  return targets;
}

/** The application ids of the postings that already have one, keyed by job id. */
export async function findApplicationsByJobs(
  sql: Sql,
  jobIds: string[],
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (jobIds.length === 0) return found;
  const rows = await sql`
    SELECT id, job_id FROM application WHERE job_id = ANY(${jobIds}::uuid[])`;
  for (const row of rows) {
    found.set(row.job_id as string, row.id as string);
  }
  return found;
}

/** What the autofill runner produced for one application. */
export interface ApplyPreparation {
  applicationId: string;
  preparedAt: string;
  formUrl: string;
  status: string;
  report: Record<string, unknown>;
  screenshotPath: string | null;
}

export interface SavePreparationInput {
  applicationId: string;
  formUrl: string;
  status: string;
  report: Record<string, unknown>;
  screenshotPath?: string | null;
}

/** Stores (or replaces) the preparation record of one application. */
export async function saveApplyPreparation(
  sql: Sql,
  input: SavePreparationInput,
): Promise<ApplyPreparation> {
  const rows = await sql`
    INSERT INTO apply_preparation (application_id, form_url, status, report, screenshot_path)
    VALUES (${input.applicationId}, ${input.formUrl}, ${input.status},
            ${sql.json(input.report as JsonInput)}, ${input.screenshotPath ?? null})
    ON CONFLICT (application_id) DO UPDATE SET
      form_url = EXCLUDED.form_url,
      status = EXCLUDED.status,
      report = EXCLUDED.report,
      screenshot_path = EXCLUDED.screenshot_path,
      prepared_at = now()
    RETURNING application_id, prepared_at, form_url, status, report, screenshot_path
  `;
  return mapPreparation(rows[0]!);
}

/** The preparation record of one application, or null when it was never prepared. */
export async function getApplyPreparation(
  sql: Sql,
  applicationId: string,
): Promise<ApplyPreparation | null> {
  const rows = await sql`
    SELECT application_id, prepared_at, form_url, status, report, screenshot_path
    FROM apply_preparation WHERE application_id = ${applicationId} LIMIT 1
  `;
  return rows.length > 0 ? mapPreparation(rows[0]!) : null;
}

function mapPreparation(row: Record<string, unknown>): ApplyPreparation {
  return {
    applicationId: row.application_id as string,
    preparedAt: (row.prepared_at as Date).toISOString(),
    formUrl: row.form_url as string,
    status: row.status as string,
    report: (row.report ?? {}) as Record<string, unknown>,
    screenshotPath: (row.screenshot_path as string | null) ?? null,
  };
}

/** What the submit runner recorded for one application. */
export interface ApplySubmission {
  applicationId: string;
  submittedAt: string | null;
  submission: Record<string, unknown>;
  confirmationPath: string | null;
}

export interface SaveSubmissionInput {
  applicationId: string;
  /** The URL that was submitted. */
  formUrl: string;
  /** null when the attempt did not produce a confirmation. */
  submittedAt: string | null;
  submission: Record<string, unknown>;
  confirmationPath?: string | null;
}

/**
 * Stores the submit attempt of one application.
 *
 * The preparation columns are left alone on conflict: a submit is a new fact
 * about an old form, not a reason to forget what was filled into it.
 */
export async function saveApplySubmission(
  sql: Sql,
  input: SaveSubmissionInput,
): Promise<void> {
  // A dry run or an unconfirmed attempt is a receipt, not a submission: the
  // preparation keeps the status it had until the site actually confirms.
  const status = input.submittedAt ? "submitted" : "prepared";
  await sql`
    INSERT INTO apply_preparation
      (application_id, form_url, status, report, submitted_at, submission, confirmation_path)
    VALUES (${input.applicationId}, ${input.formUrl}, ${status}, '{}',
            ${input.submittedAt}, ${sql.json(input.submission as JsonInput)},
            ${input.confirmationPath ?? null})
    ON CONFLICT (application_id) DO UPDATE SET
      status = CASE WHEN EXCLUDED.status = 'submitted' THEN 'submitted' ELSE apply_preparation.status END,
      submitted_at = EXCLUDED.submitted_at,
      submission = EXCLUDED.submission,
      confirmation_path = EXCLUDED.confirmation_path
  `;
}

/** The submit receipt of one application, or null when it was never submitted. */
export async function getApplySubmission(
  sql: Sql,
  applicationId: string,
): Promise<ApplySubmission | null> {
  const rows = await sql`
    SELECT application_id, submitted_at, submission, confirmation_path
    FROM apply_preparation WHERE application_id = ${applicationId} LIMIT 1`;
  const row = rows[0];
  if (!row) return null;
  return {
    applicationId: row.application_id as string,
    submittedAt: row.submitted_at ? (row.submitted_at as Date).toISOString() : null,
    submission: (row.submission ?? {}) as Record<string, unknown>,
    confirmationPath: (row.confirmation_path as string | null) ?? null,
  };
}

/** How many applications were submitted since a moment (the daily cap). */
export async function countSubmissionsSince(sql: Sql, since: Date): Promise<number> {
  const rows = await sql`
    SELECT count(*)::int AS n FROM apply_preparation WHERE submitted_at >= ${since}`;
  return Number(rows[0]?.n ?? 0);
}
