/**
 * The personal data of one user: how to get it and how to remove it (JH-048).
 *
 * Two rights live here: the right of access (a copy of everything the
 * database holds about a person, in one JSON document) and the right to
 * erasure (remove it, on request).
 *
 * The data of a user is spread over six tables, and the way back to a person
 * is the master CV: a match belongs to a master CV, a variant belongs to a
 * master CV, and an application belongs to the match or the variant it was
 * created with. The account itself has no id on those rows, so the queries
 * below walk through `master_cv` to find them.
 */
import type { Sql } from "postgres";
import { decodePiiPayload, decodePiiText } from "./pii.ts";

export interface UserDataExport {
  /** When the export was taken. */
  exportedAt: string;
  user: {
    id: string;
    email: string | null;
    locale: string;
    createdAt: string;
  };
  settings: {
    searchDefaults: unknown;
    llm: unknown;
    llmEnabled: boolean;
    answers: unknown;
    updatedAt: string;
  } | null;
  masterCvs: {
    id: string;
    version: number;
    isCurrent: boolean;
    sourceKind: string;
    createdAt: string;
    data: unknown;
  }[];
  facts: {
    id: string;
    masterCvId: string;
    kind: string;
    text: string;
    entities: string[];
    numbers: string[];
    provenance: unknown;
  }[];
  variants: {
    id: string;
    masterCvId: string;
    jobId: string | null;
    template: string;
    createdAt: string;
    data: unknown;
    factMap: unknown;
    diffSummary: unknown;
  }[];
  matches: {
    id: string;
    jobId: string;
    score: number;
    subscores: unknown;
    reasons: unknown;
    model: string | null;
    computedAt: string;
    feedback: string | null;
  }[];
  applications: {
    id: string;
    jobId: string;
    jobTitle: string;
    company: string | null;
    url: string | null;
    status: string;
    appliedAt: string | null;
    channel: string | null;
    answers: unknown;
    notes: string | null;
    updatedAt: string;
  }[];
  outcomes: {
    id: string;
    applicationId: string;
    kind: string;
    at: string;
    raw: unknown;
  }[];
}

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function isoOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

function textArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

/**
 * Everything the database holds about one user.
 *
 * The CV payloads are decrypted: the export is the user's own data, and
 * handing back ciphertext would be handing back nothing.
 *
 * The alert webhook is the one thing that is left out. It is a secret the
 * user typed in, the API never returns it, and an export file travels
 * between machines.
 */
export async function exportUserData(
  sql: Sql,
  userId: string,
): Promise<UserDataExport> {
  const userRows = await sql`
    SELECT id, email, locale, created_at FROM app_user WHERE id = ${userId}`;
  const user = userRows[0];
  if (!user) {
    throw new Error("User not found");
  }

  const settingRows = await sql`
    SELECT search_defaults, llm, llm_enabled, answers, updated_at
    FROM user_settings WHERE user_id = ${userId}`;
  const setting = settingRows[0];

  const masterRows = await sql`
    SELECT id, version, is_current, source_kind, data, created_at
    FROM master_cv WHERE user_id = ${userId} ORDER BY version`;
  const masterCvs = [];
  for (const row of masterRows) {
    masterCvs.push({
      id: row.id as string,
      version: row.version as number,
      isCurrent: Boolean(row.is_current),
      sourceKind: row.source_kind as string,
      createdAt: iso(row.created_at),
      data: await decodePiiPayload(row.data),
    });
  }

  const factRows = await sql`
    SELECT f.id, f.master_cv_id, f.kind, f.text, f.entities, f.numbers, f.provenance
    FROM cv_fact f
    JOIN master_cv m ON m.id = f.master_cv_id
    WHERE m.user_id = ${userId}
    ORDER BY f.master_cv_id, f.id`;
  const facts = [];
  for (const row of factRows) {
    facts.push({
      id: row.id as string,
      masterCvId: row.master_cv_id as string,
      kind: row.kind as string,
      text: await decodePiiText(row.text),
      entities: textArray(row.entities),
      numbers: textArray(row.numbers),
      provenance: row.provenance,
    });
  }

  const variantRows = await sql`
    SELECT v.id, v.master_cv_id, v.job_id, v.template, v.data, v.fact_map,
           v.diff_summary, v.created_at
    FROM cv_variant v
    JOIN master_cv m ON m.id = v.master_cv_id
    WHERE m.user_id = ${userId}
    ORDER BY v.created_at`;
  const variants = [];
  for (const row of variantRows) {
    variants.push({
      id: row.id as string,
      masterCvId: row.master_cv_id as string,
      jobId: (row.job_id as string | null) ?? null,
      template: row.template as string,
      createdAt: iso(row.created_at),
      data: await decodePiiPayload(row.data),
      factMap: row.fact_map,
      diffSummary: row.diff_summary,
    });
  }

  const matchRows = await sql`
    SELECT mt.id, mt.job_id, mt.score, mt.subscores, mt.reasons, mt.model,
           mt.computed_at, mt.feedback
    FROM match mt
    JOIN master_cv m ON m.id = mt.master_cv_id
    WHERE m.user_id = ${userId}
    ORDER BY mt.computed_at`;
  const matches = matchRows.map((row) => ({
    id: row.id as string,
    jobId: row.job_id as string,
    score: Number(row.score),
    subscores: row.subscores,
    reasons: row.reasons,
    model: (row.model as string | null) ?? null,
    computedAt: iso(row.computed_at),
    feedback: (row.feedback as string | null) ?? null,
  }));

  const applicationRows = await sql`
    SELECT a.id, a.job_id, j.title AS job_title, c.name AS company, a.status,
           a.applied_at, a.channel, a.answers, a.notes, a.updated_at,
           (SELECT s.url FROM job_source s WHERE s.job_id = j.id
            ORDER BY s.first_seen_at LIMIT 1) AS url
    FROM application a
    JOIN job j ON j.id = a.job_id
    LEFT JOIN company c ON c.id = j.company_id
    WHERE a.match_id IN (
            SELECT mt.id FROM match mt
            JOIN master_cv m ON m.id = mt.master_cv_id WHERE m.user_id = ${userId})
       OR a.cv_variant_id IN (
            SELECT v.id FROM cv_variant v
            JOIN master_cv m ON m.id = v.master_cv_id WHERE m.user_id = ${userId})
    ORDER BY a.updated_at DESC`;
  const applications = applicationRows.map((row) => ({
    id: row.id as string,
    jobId: row.job_id as string,
    jobTitle: row.job_title as string,
    company: (row.company as string | null) ?? null,
    url: (row.url as string | null) ?? null,
    status: row.status as string,
    appliedAt: isoOrNull(row.applied_at),
    channel: (row.channel as string | null) ?? null,
    answers: row.answers,
    notes: (row.notes as string | null) ?? null,
    updatedAt: iso(row.updated_at),
  }));

  const outcomeRows = await sql`
    SELECT oe.id, oe.application_id, oe.kind, oe.at, oe.raw
    FROM outcome_event oe
    WHERE oe.application_id IN (
      SELECT a.id FROM application a
      WHERE a.match_id IN (
              SELECT mt.id FROM match mt
              JOIN master_cv m ON m.id = mt.master_cv_id WHERE m.user_id = ${userId})
         OR a.cv_variant_id IN (
              SELECT v.id FROM cv_variant v
              JOIN master_cv m ON m.id = v.master_cv_id WHERE m.user_id = ${userId}))
    ORDER BY oe.at`;
  const outcomes = outcomeRows.map((row) => ({
    id: row.id as string,
    applicationId: row.application_id as string,
    kind: row.kind as string,
    at: iso(row.at),
    raw: row.raw,
  }));

  return {
    exportedAt: new Date().toISOString(),
    user: {
      id: user.id as string,
      email: (user.email as string | null) ?? null,
      locale: user.locale as string,
      createdAt: iso(user.created_at),
    },
    settings: setting
      ? {
          searchDefaults: setting.search_defaults,
          llm: setting.llm,
          llmEnabled: Boolean(setting.llm_enabled),
          answers: setting.answers,
          updatedAt: iso(setting.updated_at),
        }
      : null,
    masterCvs,
    facts,
    variants,
    matches,
    applications,
    outcomes,
  };
}

interface UserRowCounts {
  masterCv: number;
  fact: number;
  variant: number;
  match: number;
  settings: number;
}

/** How many rows of every table belong to the user. */
async function countUserRows(sql: Sql, userId: string): Promise<UserRowCounts> {
  const [master, fact, variant, match, settings] = await Promise.all([
    sql`SELECT count(*)::int AS n FROM master_cv WHERE user_id = ${userId}`,
    sql`SELECT count(*)::int AS n FROM cv_fact f
         JOIN master_cv m ON m.id = f.master_cv_id WHERE m.user_id = ${userId}`,
    sql`SELECT count(*)::int AS n FROM cv_variant v
         JOIN master_cv m ON m.id = v.master_cv_id WHERE m.user_id = ${userId}`,
    sql`SELECT count(*)::int AS n FROM match mt
         JOIN master_cv m ON m.id = mt.master_cv_id WHERE m.user_id = ${userId}`,
    sql`SELECT count(*)::int AS n FROM user_settings WHERE user_id = ${userId}`,
  ]);
  return {
    masterCv: master[0]!.n as number,
    fact: fact[0]!.n as number,
    variant: variant[0]!.n as number,
    match: match[0]!.n as number,
    settings: settings[0]!.n as number,
  };
}

export interface DeleteUserDataOptions {
  /** Remove the account itself too, not only the data inside it. */
  account?: boolean;
}

export interface DeleteUserDataResult {
  /** How many rows were removed, per table. */
  tables: Record<string, number>;
  /** True when the account itself was removed. */
  accountDeleted: boolean;
}

/**
 * Remove the personal data of one user.
 *
 * The applications go first: they point at a match or a variant, and their
 * outcome events cascade with them. What is left is deleted per table, so
 * the result says exactly what was removed.
 *
 * The postings are never touched. They are public data that many users
 * share, and they are not personal data of this one.
 */
export async function deleteUserData(
  sql: Sql,
  userId: string,
  options: DeleteUserDataOptions = {},
): Promise<DeleteUserDataResult> {
  const tables: Record<string, number> = {};

  // The applications go first: they point at a match or a variant, and their
  // outcome events cascade with them.
  const outcomeRows = await sql`
    SELECT count(*)::int AS n FROM outcome_event oe
    WHERE oe.application_id IN (
      SELECT a.id FROM application a
      WHERE a.match_id IN (
              SELECT mt.id FROM match mt
              JOIN master_cv m ON m.id = mt.master_cv_id WHERE m.user_id = ${userId})
         OR a.cv_variant_id IN (
              SELECT v.id FROM cv_variant v
              JOIN master_cv m ON m.id = v.master_cv_id WHERE m.user_id = ${userId}))`;
  tables["outcome_event"] = outcomeRows[0]!.n as number;

  const applicationRows = await sql`
    DELETE FROM application a
    WHERE a.match_id IN (
            SELECT mt.id FROM match mt
            JOIN master_cv m ON m.id = mt.master_cv_id WHERE m.user_id = ${userId})
       OR a.cv_variant_id IN (
            SELECT v.id FROM cv_variant v
            JOIN master_cv m ON m.id = v.master_cv_id WHERE m.user_id = ${userId})
    RETURNING a.id`;
  tables["application"] = applicationRows.length;

  if (options.account) {
    // The account cascades: master_cv, and with it the facts, the variants
    // and the matches; the settings go with the user id.
    const counts = await countUserRows(sql, userId);
    const userRows = await sql`
      DELETE FROM app_user WHERE id = ${userId} RETURNING id`;
    tables["app_user"] = userRows.length;
    tables["master_cv"] = counts.masterCv;
    tables["cv_fact"] = counts.fact;
    tables["cv_variant"] = counts.variant;
    tables["match"] = counts.match;
    tables["user_settings"] = counts.settings;
    return { tables, accountDeleted: userRows.length > 0 };
  }

  const matchRows = await sql`
    DELETE FROM match mt
    USING master_cv m
    WHERE m.id = mt.master_cv_id AND m.user_id = ${userId}
    RETURNING mt.id`;
  tables["match"] = matchRows.length;

  const variantRows = await sql`
    DELETE FROM cv_variant v
    USING master_cv m
    WHERE m.id = v.master_cv_id AND m.user_id = ${userId}
    RETURNING v.id`;
  tables["cv_variant"] = variantRows.length;

  const factRows = await sql`
    DELETE FROM cv_fact f
    USING master_cv m
    WHERE m.id = f.master_cv_id AND m.user_id = ${userId}
    RETURNING f.id`;
  tables["cv_fact"] = factRows.length;

  const masterRows = await sql`
    DELETE FROM master_cv WHERE user_id = ${userId} RETURNING id`;
  tables["master_cv"] = masterRows.length;

  const settingRows = await sql`
    DELETE FROM user_settings WHERE user_id = ${userId} RETURNING user_id`;
  tables["user_settings"] = settingRows.length;

  return { tables, accountDeleted: false };
}
