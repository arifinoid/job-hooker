/**
 * The data retention policy (JH-048).
 *
 * Every table that holds data needs an answer to two questions: how long is
 * the data kept, and what happens when it gets too old? This module is the
 * single answer to both: `RETENTION_POLICY` is what the user is shown, and
 * `purgeExpiredData` is the code that enforces it.
 *
 * Two kinds of data live in this database:
 * - personal data: the CV, the facts, the tailored variants, the applications
 *   and the outcomes. It belongs to the user, and it is only removed when the
 *   user asks for it — never on a timer.
 * - operational data: the LLM cache, the connector log, the postings. It
 *   belongs to the operator and expires on its own.
 *
 * The purge never removes personal data automatically. A CV that is a year old
 * is still the CV the user is applying with, and a match score is the history
 * the feedback loop learns from.
 */
import type { Sql } from "postgres";

/** One row of the retention policy. */
export interface RetentionRule {
  /** The table the rule is about. */
  table: string;
  /** What the data in the table is used for. */
  purpose: string;
  /**
   * How many days the data is kept.
   *
   * `null` means there is no timer: the data is kept until the account is
   * deleted.
   */
  ttlDays: number | null;
  /** Why the TTL is what it is. */
  reason: string;
  /** True when the rows identify a person. */
  personal: boolean;
  /** True when the purge may remove rows on its own. */
  purgeable: boolean;
}

/** The LLM cache is a cache, not a source of truth. */
export const LLM_CACHE_TTL_DAYS = 30;

/** The connector log is an operational trace. */
export const CONNECTOR_RUN_TTL_DAYS = 90;

/** A tailored CV can always be regenerated from the master CV. */
export const CV_VARIANT_TTL_DAYS = 365;

/** A posting that nobody has seen for a year is not worth keeping. */
export const JOB_TTL_DAYS = 365;

/**
 * The retention policy, table by table.
 *
 * This list is the source of truth: the documentation, the web page and the
 * purge command all read it, so they cannot drift apart.
 */
export const RETENTION_POLICY: RetentionRule[] = [
  {
    table: "app_user",
    purpose: "The account itself: email, locale and the creation date.",
    ttlDays: null,
    reason:
      "The account has to exist for the product to work. It is removed when " +
      "the user deletes the account.",
    personal: true,
    purgeable: false,
  },
  {
    table: "user_settings",
    purpose:
      "Preferences, the LLM opt-in and the answers typed into the ATS forms.",
    ttlDays: null,
    reason:
      "The preferences belong to the account, and the answers are personal " +
      "data: they are removed with the account or on an explicit delete.",
    personal: true,
    purgeable: false,
  },
  {
    table: "master_cv",
    purpose: "The CV the user uploaded, with every version of it.",
    ttlDays: null,
    reason:
      "The CV is the core asset of the product. Older versions stay available " +
      "until the account is deleted.",
    personal: true,
    purgeable: false,
  },
  {
    table: "cv_fact",
    purpose: "The atomic facts extracted from the CV.",
    ttlDays: null,
    reason:
      "The facts are the CV in another shape, so they live exactly as long as " +
      "the CV they came from.",
    personal: true,
    purgeable: false,
  },
  {
    table: "cv_variant",
    purpose: "A CV tailored to one posting.",
    ttlDays: CV_VARIANT_TTL_DAYS,
    reason:
      "A variant can be regenerated from the master CV, so a year is enough " +
      "to revisit an old application. A variant an application still points " +
      "at is never purged.",
    personal: true,
    purgeable: true,
  },
  {
    table: "match",
    purpose:
      "The score of a CV against a posting, with the reasons behind it.",
    ttlDays: null,
    reason:
      "The feedback loop (JH-053) reads the scores of the past, so they are " +
      "kept for as long as the CV they belong to.",
    personal: true,
    purgeable: false,
  },
  {
    table: "application",
    purpose: "The record of an application: status, channel and notes.",
    ttlDays: null,
    reason:
      "The application history is the user's own job-search record. It is " +
      "their data, so it is removed on request and not on a timer.",
    personal: true,
    purgeable: false,
  },
  {
    table: "outcome_event",
    purpose: "How an application ended: replied, rejected, ghosted, ...",
    ttlDays: null,
    reason:
      "The outcome events are the history the insights are computed from, and " +
      "they belong to the application they belong to.",
    personal: true,
    purgeable: false,
  },
  {
    table: "llm_cache",
    purpose: "Cached LLM answers, keyed by a hash of the prompt.",
    ttlDays: LLM_CACHE_TTL_DAYS,
    reason:
      "A cache is never a source of truth: the same request can be made " +
      "again. A month keeps the repeat cost low without keeping stale text " +
      "around. The cache can hold CV text, so it is treated as personal data.",
    personal: true,
    purgeable: true,
  },
  {
    table: "job",
    purpose: "The postings the connectors found.",
    ttlDays: JOB_TTL_DAYS,
    reason:
      "A posting that no source has seen for a year is not coming back. A " +
      "posting an application, a match or a variant points at is never " +
      "purged, because deleting it would take the user's own data with it.",
    personal: false,
    purgeable: true,
  },
  {
    table: "job_source",
    purpose: "Where a posting came from: the source, the id and the url.",
    ttlDays: JOB_TTL_DAYS,
    reason:
      "The provenance of a posting, removed together with the posting itself.",
    personal: false,
    purgeable: true,
  },
  {
    table: "job_keyword",
    purpose: "The keywords extracted from a posting.",
    ttlDays: JOB_TTL_DAYS,
    reason:
      "The keywords belong to the posting, so they are removed with it.",
    personal: false,
    purgeable: true,
  },
  {
    table: "company",
    purpose: "The company names of the postings.",
    ttlDays: null,
    reason:
      "A company name is shared by every posting of that company, so it has " +
      "no timer of its own. A company no posting points at any more is " +
      "garbage and is collected.",
    personal: false,
    purgeable: true,
  },
  {
    table: "connector_run",
    purpose: "The health log of the connectors: runs, records and errors.",
    ttlDays: CONNECTOR_RUN_TTL_DAYS,
    reason:
      "The log is only interesting while a connector misbehaves. A quarter " +
      "is enough to spot a broken source.",
    personal: false,
    purgeable: true,
  },
  {
    table: "role_playbook",
    purpose: "The curated keyword playbooks of the role families.",
    ttlDays: null,
    reason:
      "Curated reference data, not something a user creates. It is replaced " +
      "by a new version, never expired.",
    personal: false,
    purgeable: false,
  },
];

export interface PurgeOptions {
  /**
   * Report what would go without deleting it.
   *
   * Defaults to `true`: a purge is a destructive operation, so the operator
   * has to ask for it twice.
   */
  dryRun?: boolean;
  /** Override the TTL of every rule, in days. */
  days?: number;
  /** The moment the TTLs are measured from. Defaults to now. */
  now?: Date;
}

export interface PurgeStep {
  /** The table the step cleaned. */
  table: string;
  /** What the step removed, in one line. */
  what: string;
  /** How many rows were removed (or would be removed). */
  deleted: number;
}

export interface PurgeResult {
  /** True when nothing was deleted. */
  dryRun: boolean;
  steps: PurgeStep[];
  /** The total number of rows removed (or that would be removed). */
  total: number;
}

/** The moment a TTL expires, counted from `now`. */
function cutoff(now: Date, days: number): Date {
  return new Date(now.getTime() - days * 86_400_000);
}

/**
 * Delete the data that is past its retention TTL.
 *
 * The personal data is never touched: the purge only removes the operational
 * data that expired, plus the tailored variants and the postings that nobody
 * references any more. Deleting a user's data is a separate, explicit
 * operation (`deleteUserData`).
 */
export async function purgeExpiredData(
  sql: Sql,
  options: PurgeOptions = {},
): Promise<PurgeResult> {
  const dryRun = options.dryRun ?? true;
  const now = options.now ?? new Date();
  const days = (rule: number): number => options.days ?? rule;
  const steps: PurgeStep[] = [];

  // The LLM cache: a month old answers are worthless.
  const cacheCutoff = cutoff(now, days(LLM_CACHE_TTL_DAYS));
  const cacheRows = await sql`
    SELECT count(*)::int AS n FROM llm_cache WHERE created_at < ${cacheCutoff}`;
  const cacheCount = cacheRows[0]!.n as number;
  if (!dryRun && cacheCount > 0) {
    await sql`DELETE FROM llm_cache WHERE created_at < ${cacheCutoff}`;
  }
  steps.push({
    table: "llm_cache",
    what: `older than ${days(LLM_CACHE_TTL_DAYS)} days`,
    deleted: cacheCount,
  });

  // The connector log: a quarter is enough to spot a broken source.
  const runCutoff = cutoff(now, days(CONNECTOR_RUN_TTL_DAYS));
  const runRows = await sql`
    SELECT count(*)::int AS n FROM connector_run WHERE started_at < ${runCutoff}`;
  const runCount = runRows[0]!.n as number;
  if (!dryRun && runCount > 0) {
    await sql`DELETE FROM connector_run WHERE started_at < ${runCutoff}`;
  }
  steps.push({
    table: "connector_run",
    what: `older than ${days(CONNECTOR_RUN_TTL_DAYS)} days`,
    deleted: runCount,
  });

  // The tailored variants: a variant an application still points at stays,
  // because that application has to keep the CV it was sent.
  const variantCutoff = cutoff(now, days(CV_VARIANT_TTL_DAYS));
  const variantRows = await sql`
    SELECT count(*)::int AS n FROM cv_variant v
    WHERE v.created_at < ${variantCutoff}
      AND NOT EXISTS (SELECT 1 FROM application a WHERE a.cv_variant_id = v.id)`;
  const variantCount = variantRows[0]!.n as number;
  if (!dryRun && variantCount > 0) {
    await sql`
      DELETE FROM cv_variant v
      WHERE v.created_at < ${variantCutoff}
        AND NOT EXISTS (SELECT 1 FROM application a WHERE a.cv_variant_id = v.id)`;
  }
  steps.push({
    table: "cv_variant",
    what: `older than ${days(CV_VARIANT_TTL_DAYS)} days and unused by an application`,
    deleted: variantCount,
  });

  // The postings: a posting no source has seen for a year is gone, unless a
  // match, an application or a variant points at it. Deleting such a posting
  // would take the user's own data with it (the match cascades).
  const jobCutoff = cutoff(now, days(JOB_TTL_DAYS));
  const jobRows = await sql`
    SELECT count(*)::int AS n FROM job j
    WHERE j.last_seen_at < ${jobCutoff}
      AND NOT EXISTS (SELECT 1 FROM application a WHERE a.job_id = j.id)
      AND NOT EXISTS (SELECT 1 FROM match m WHERE m.job_id = j.id)
      AND NOT EXISTS (SELECT 1 FROM cv_variant v WHERE v.job_id = j.id)`;
  const jobCount = jobRows[0]!.n as number;
  if (!dryRun && jobCount > 0) {
    await sql`
      DELETE FROM job j
      WHERE j.last_seen_at < ${jobCutoff}
        AND NOT EXISTS (SELECT 1 FROM application a WHERE a.job_id = j.id)
        AND NOT EXISTS (SELECT 1 FROM match m WHERE m.job_id = j.id)
        AND NOT EXISTS (SELECT 1 FROM cv_variant v WHERE v.job_id = j.id)`;
  }
  steps.push({
    table: "job",
    what: `not seen for ${days(JOB_TTL_DAYS)} days and referenced by nobody`,
    deleted: jobCount,
  });

  // The company names: a company no posting points at any more is garbage.
  const companyRows = await sql`
    SELECT count(*)::int AS n FROM company c
    WHERE NOT EXISTS (SELECT 1 FROM job j WHERE j.company_id = c.id)`;
  const companyCount = companyRows[0]!.n as number;
  if (!dryRun && companyCount > 0) {
    await sql`DELETE FROM company c
      WHERE NOT EXISTS (SELECT 1 FROM job j WHERE j.company_id = c.id)`;
  }
  steps.push({
    table: "company",
    what: "without any posting",
    deleted: companyCount,
  });

  return {
    dryRun,
    steps,
    total: steps.reduce((sum, step) => sum + step.deleted, 0),
  };
}
