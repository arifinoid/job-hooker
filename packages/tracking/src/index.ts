export * from "./answers.ts";
/**
 * Tracking CRM: application lifecycle + outcome events.
 * Tables: application, outcome_event (from migration 0001_core.sql)
 */
import type { Sql } from "@jh/db";

/** JSONB params must go through `sql.json()` so they are not stored as a string. */
type JsonInput = Parameters<Sql["json"]>[0];

export interface ApplicationStatus {
  applicationId: string;
  jobId: string;
  jobTitle?: string | null;
  jobCompany?: string | null;
  jobUrl?: string | null;
  cvVariantId: string | null;
  status: string;
  appliedAt: string | null;
  channel: string | null;
  answers: Record<string, unknown>;
  notes: string | null;
  updatedAt: string;
}

export interface CreateApplicationInput {
  jobId: string;
  cvVariantId?: string;
  matchId?: string;
  channel?: string;
  answers?: Record<string, unknown>;
  notes?: string;
}

export interface UpdateApplicationInput {
  status?: string;
  appliedAt?: string | null;
  channel?: string | null;
  answers?: Record<string, unknown>;
  notes?: string | null;
}

export interface OutcomeEventInput {
  applicationId: string;
  kind: "applied" | "replied" | "interview" | "offer" | "rejected" | "ghosted";
  raw?: Record<string, unknown>;
}

/**
 * Create or get existing application for a job (idempotent via UNIQUE job_id).
 * Returns the application row.
 */
export async function createApplication(
  sql: Sql,
  input: CreateApplicationInput,
): Promise<ApplicationStatus> {
  const rows = await sql`
    INSERT INTO application (job_id, match_id, cv_variant_id, channel, answers, notes)
    VALUES (${input.jobId}, ${input.matchId ?? null}, ${input.cvVariantId ?? null},
            ${input.channel ?? null}, ${sql.json((input.answers ?? {}) as JsonInput)},
            ${input.notes ?? null})
    ON CONFLICT (job_id) DO UPDATE SET
      match_id = EXCLUDED.match_id,
      cv_variant_id = EXCLUDED.cv_variant_id,
      channel = EXCLUDED.channel,
      answers = EXCLUDED.answers,
      notes = EXCLUDED.notes,
      updated_at = now()
    RETURNING id, job_id, match_id, cv_variant_id, status, applied_at, channel, answers, notes, updated_at
  `;
  return mapApplication(rows[0]!);
}

/**
 * Update application status and fields.
 */
export async function updateApplication(
  sql: Sql,
  applicationId: string,
  input: UpdateApplicationInput,
): Promise<ApplicationStatus | null> {
  const sets: string[] = ["updated_at = now()"];
  const params: NonNullable<Parameters<Sql["unsafe"]>[1]> = [];

  if (input.status !== undefined) {
    sets.push(`status = $${sets.length}`);
    params.push(input.status);
  }
  if (input.appliedAt !== undefined) {
    sets.push(`applied_at = $${sets.length}`);
    params.push(input.appliedAt);
  }
  if (input.channel !== undefined) {
    sets.push(`channel = $${sets.length}`);
    params.push(input.channel);
  }
  if (input.answers !== undefined) {
    sets.push(`answers = $${sets.length}::jsonb`);
    params.push(sql.json(input.answers as JsonInput));
  }
  if (input.notes !== undefined) {
    sets.push(`notes = $${sets.length}`);
    params.push(input.notes);
  }

  if (sets.length === 1) return getApplication(sql, applicationId);

  params.push(applicationId);
  const rows = await sql.unsafe(
    `UPDATE application SET ${sets.join(", ")} WHERE id = $${params.length} RETURNING id, job_id, match_id, cv_variant_id, status, applied_at, channel, answers, notes, updated_at`,
    params,
  );
  return rows.length > 0 ? mapApplication(rows[0]!) : null;
}

/**
 * Get application by ID.
 */
export async function getApplication(
  sql: Sql,
  applicationId: string,
): Promise<ApplicationStatus | null> {
  const rows = await sql`
    SELECT a.id, a.job_id, a.match_id, a.cv_variant_id, a.status, a.applied_at,
           a.channel, a.answers, a.notes, a.updated_at,
           j.title AS job_title, c.name AS job_company,
           (SELECT url FROM job_source js WHERE js.job_id = a.job_id ORDER BY first_seen_at LIMIT 1) AS job_url
    FROM application a
    JOIN job j ON j.id = a.job_id
    LEFT JOIN company c ON c.id = j.company_id
    WHERE a.id = ${applicationId}
  `;
  return rows.length > 0 ? mapApplication(rows[0]!) : null;
}

/**
 * Get application by job ID.
 */
export async function getApplicationByJob(
  sql: Sql,
  jobId: string,
): Promise<ApplicationStatus | null> {
  const rows = await sql`
    SELECT a.id, a.job_id, a.match_id, a.cv_variant_id, a.status, a.applied_at,
           a.channel, a.answers, a.notes, a.updated_at,
           j.title AS job_title, c.name AS job_company,
           (SELECT url FROM job_source js WHERE js.job_id = a.job_id ORDER BY first_seen_at LIMIT 1) AS job_url
    FROM application a
    JOIN job j ON j.id = a.job_id
    LEFT JOIN company c ON c.id = j.company_id
    WHERE a.job_id = ${jobId}
  `;
  return rows.length > 0 ? mapApplication(rows[0]!) : null;
}

/** The filters shared by the list and the count query. */
export interface ApplicationFilter {
  status?: string[];
  userId?: string;
  search?: string;
}

/** Position of the last row of a page: the keyset, not an offset. */
export interface ApplicationCursor {
  /**
   * The last row's `updated_at` with the precision the column stores.
   *
   * `updated_at` is `timestamptz`, so it keeps microseconds, while a JS `Date`
   * only keeps milliseconds. A cursor built from `toISOString()` therefore
   * lands *between* two rows that share a millisecond, and the keyset then
   * repeats or skips them.
   */
  updatedAt: string;
  id: string;
}

/** Opaque token so clients cannot depend on the shape (or forge a position). */
export function encodeApplicationCursor(cursor: ApplicationCursor): string {
  return Buffer.from(
    JSON.stringify({ u: cursor.updatedAt, i: cursor.id }),
    "utf8",
  ).toString("base64url");
}

/** Returns null for anything that is not a cursor this module produced. */
export function decodeApplicationCursor(value: string): ApplicationCursor | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { u, i } = parsed as { u?: unknown; i?: unknown };
  if (typeof u !== "string" || typeof i !== "string") return null;
  if (!u || !i || Number.isNaN(Date.parse(u))) return null;
  return { updatedAt: u, id: i };
}

/** Builds the WHERE clause shared by every application query. */
function applicationFilter(
  filter: ApplicationFilter,
  cursor?: ApplicationCursor,
): {
  whereClause: string;
  params: (string | number | string[])[];
} {
  const conditions: string[] = [];
  const params: (string | number | string[])[] = [];

  if (filter.status?.length) {
    conditions.push(`a.status = ANY($${conditions.length + 1})`);
    params.push(filter.status);
  }

  if (filter.userId) {
    // `application` has no user_id yet (JH-077). Ownership is derived from the
    // CV that produced the row: the tailored variant, or the match it came from.
    // Rows with neither predate ownership tracking and cannot belong to another
    // user, so they stay visible until JH-077 adds the column.
    const placeholder = `$${conditions.length + 1}`;
    conditions.push(`(
      EXISTS (
        SELECT 1 FROM cv_variant vcv
        JOIN master_cv vmc ON vmc.id = vcv.master_cv_id
        WHERE vcv.id = a.cv_variant_id AND vmc.user_id = ${placeholder}
      )
      OR EXISTS (
        SELECT 1 FROM match am
        JOIN master_cv amc ON amc.id = am.master_cv_id
        WHERE am.id = a.match_id AND amc.user_id = ${placeholder}
      )
      OR (a.cv_variant_id IS NULL AND a.match_id IS NULL)
    )`);
    params.push(filter.userId);
  }

  if (filter.search) {
    const placeholder = `$${conditions.length + 1}`;
    conditions.push(`(j.title ILIKE ${placeholder} OR c.name ILIKE ${placeholder})`);
    params.push(`%${filter.search}%`);
  }

  if (cursor) {
    // Keyset: everything strictly "older" than the last row of the previous page.
    // The id breaks ties on identical updated_at, so no row is skipped or repeated.
    const at = `$${conditions.length + 1}`;
    const id = `$${conditions.length + 2}`;
    // `::text` first, then the cast: the driver decides how to send a parameter
    // from the type the query asks for, and its timestamptz serializer goes
    // through a JS Date, which drops the microseconds. Asking for text keeps
    // the cursor string intact and lets Postgres parse it.
    conditions.push(`(a.updated_at, a.id) < (${at}::text::timestamptz, ${id}::uuid)`);
    params.push(cursor.updatedAt, cursor.id);
  }

  return {
    whereClause: conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "",
    params,
  };
}

export interface ApplicationPage {
  items: ApplicationStatus[];
  /** Cursor for the next page; null when this page is the last one. */
  nextCursor: string | null;
}

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

/**
 * One page of applications, ordered by (updated_at, id) descending.
 *
 * Keyset pagination instead of LIMIT/OFFSET: the position is a value in the
 * data, so inserting or updating an application while the client scrolls
 * cannot duplicate or skip rows. It also avoids the COUNT(*) the old
 * offset-based UI needed to know the number of pages.
 */
export async function listApplicationsPage(
  sql: Sql,
  options: ApplicationFilter & { limit?: number; cursor?: ApplicationCursor } = {},
): Promise<ApplicationPage> {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const { whereClause, params } = applicationFilter(options, options.cursor);

  // One extra row tells us whether another page exists without a second query.
  params.push(limit + 1);

  const sqlQuery = `
    SELECT a.id, a.job_id, a.match_id, a.cv_variant_id, a.status, a.applied_at,
           a.channel, a.answers, a.notes, a.updated_at,
           -- Microseconds on purpose: the cursor is built from this, not from
           -- a.updated_at, which the driver hands back as a millisecond Date.
           to_json(a.updated_at)#>>'{}' AS updated_at_key,
           j.title AS job_title, c.name AS job_company,
           (SELECT url FROM job_source js WHERE js.job_id = a.job_id ORDER BY first_seen_at LIMIT 1) AS job_url
    FROM application a
    JOIN job j ON j.id = a.job_id
    LEFT JOIN company c ON c.id = j.company_id
    ${whereClause}
    ORDER BY a.updated_at DESC, a.id DESC
    LIMIT $${params.length}
  `;

  const rows = await sql.unsafe(sqlQuery, params);
  const items = rows.slice(0, limit).map(mapApplication);
  const lastRow = rows[limit - 1];
  const nextCursor =
    rows.length > limit && lastRow
      ? encodeApplicationCursor({
          updatedAt: lastRow.updated_at_key as string,
          id: lastRow.id as string,
        })
      : null;

  return { items, nextCursor };
}

/** First page as a plain array, for callers that do not paginate (CLI). */
export async function listApplications(
  sql: Sql,
  options: ApplicationFilter & { limit?: number } = {},
): Promise<ApplicationStatus[]> {
  const page = await listApplicationsPage(sql, options);
  return page.items;
}

/**
 * Add outcome event (applied, replied, interview, offer, rejected, ghosted).
 */
export async function addOutcomeEvent(
  sql: Sql,
  input: OutcomeEventInput,
): Promise<{ id: string; kind: string; at: string }> {
  const rows = await sql`
    INSERT INTO outcome_event (application_id, kind, raw)
    VALUES (${input.applicationId}, ${input.kind}, ${sql.json((input.raw ?? {}) as JsonInput)})
    RETURNING id, kind, at
  `;
  return { id: rows[0]!.id as string, kind: rows[0]!.kind as string, at: (rows[0]!.at as Date).toISOString() };
}

/**
 * Get outcome events for an application.
 */
export async function getOutcomeEvents(
  sql: Sql,
  applicationId: string,
): Promise<{ id: string; kind: string; at: string; raw: Record<string, unknown> }[]> {
  const rows = await sql`
    SELECT id, kind, at, raw FROM outcome_event
    WHERE application_id = ${applicationId}
    ORDER BY at DESC
  `;
  return rows.map((r) => ({
    id: r.id as string,
    kind: r.kind as string,
    at: (r.at as Date).toISOString(),
    raw: r.raw as Record<string, unknown>,
  }));
}

/**
 * Get applications needing follow-up (applied > 7 days ago, no status change).
 */
export async function getStaleApplications(
  sql: Sql,
  days = 7,
): Promise<ApplicationStatus[]> {
  const rows = await sql`
    SELECT a.id, a.job_id, a.match_id, a.cv_variant_id, a.status, a.applied_at,
           a.channel, a.answers, a.notes, a.updated_at,
           j.title AS job_title, c.name AS job_company,
           (SELECT url FROM job_source js WHERE js.job_id = a.job_id ORDER BY first_seen_at LIMIT 1) AS job_url
    FROM application a
    JOIN job j ON j.id = a.job_id
    LEFT JOIN company c ON c.id = j.company_id
    WHERE a.status = 'applied'
      AND a.applied_at IS NOT NULL
      AND a.applied_at < now() - ${days} * interval '1 day'
    ORDER BY a.applied_at ASC
  `;
  return rows.map(mapApplication);
}

/**
 * Count applications by status.
 */
export async function countApplicationsByStatus(
  sql: Sql,
): Promise<Record<string, number>> {
  const rows = await sql`
    SELECT status, count(*)::int AS n FROM application GROUP BY status
  `;
  return Object.fromEntries(rows.map((r) => [r.status as string, Number(r.n)]));
}

function mapApplication(r: Record<string, unknown>): ApplicationStatus {
  return {
    applicationId: r.id as string,
    jobId: r.job_id as string,
    jobTitle: (r.job_title as string | null) ?? null,
    jobCompany: (r.job_company as string | null) ?? null,
    jobUrl: (r.job_url as string | null) ?? null,
    cvVariantId: r.cv_variant_id as string | null,
    status: r.status as string,
    appliedAt: r.applied_at ? (r.applied_at as Date).toISOString() : null,
    channel: r.channel as string | null,
    answers: r.answers as Record<string, unknown>,
    notes: r.notes as string | null,
    updatedAt: (r.updated_at as Date).toISOString(),
  };
}