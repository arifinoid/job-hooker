/**
 * The retention policy and the purge (JH-048).
 *
 * The purge is the only thing in the codebase that deletes data on a timer,
 * so the test is strict about two things: the expired rows go, and the rows
 * that are still fresh (or that the user still needs) stay.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "postgres";
import { connectDb, ensureDefaultUser, saveMasterCv } from "./index";
import { purgeExpiredData, RETENTION_POLICY } from "./retention";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

/** The moment the purge measures the TTLs from. */
const NOW = new Date("2026-01-01T00:00:00.000Z");

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * 86_400_000);
}

describe("the retention policy", () => {
  it("covers every table that holds data", () => {
    const tables = RETENTION_POLICY.map((rule) => rule.table);
    for (const expected of [
      "app_user",
      "user_settings",
      "master_cv",
      "cv_fact",
      "cv_variant",
      "match",
      "application",
      "outcome_event",
      "llm_cache",
      "job",
      "job_source",
      "job_keyword",
      "company",
      "connector_run",
    ]) {
      expect(tables).toContain(expected);
    }
  });

  it("never expires the data of the user on a timer", () => {
    const personal = RETENTION_POLICY.filter((rule) => rule.personal);
    const onATimer = personal
      .filter((rule) => rule.ttlDays !== null)
      .map((rule) => rule.table);
    // The LLM cache and the tailored variants are the only personal data that
    // may expire, and they hold nothing the user cannot get back.
    expect(onATimer.sort()).toEqual(["cv_variant", "llm_cache"]);
  });

  it("gives every rule a purpose and a reason", () => {
    for (const rule of RETENTION_POLICY) {
      expect(rule.purpose.length).toBeGreaterThan(10);
      expect(rule.reason.length).toBeGreaterThan(10);
      if (rule.ttlDays !== null) expect(rule.ttlDays).toBeGreaterThan(0);
    }
  });
});

dbDescribe("purgeExpiredData", () => {
  let sql: Sql;
  let userId: string;
  let masterId: string;
  const runId = crypto.randomUUID();
  const createdJobIds: string[] = [];

  beforeAll(async () => {
    sql = await connectDb();
    userId = await ensureDefaultUser(sql, `retention-${runId}@local`);
    const saved = await saveMasterCv(
      sql,
      userId,
      {
        contact: { name: "Dev Example", email: "dev@example.com", links: [] },
        summary: "Backend engineer.",
        experience: [],
        education: [],
        skills: ["TypeScript"],
        projects: [],
        certifications: [],
        meta: { parsedAt: NOW.toISOString(), parserVersion: "test", sourceKind: "json_resume" },
      },
      "json_resume",
      { facts: [] },
    );
    masterId = saved.id;
  });

  afterAll(async () => {
    if (userId) await sql`DELETE FROM app_user WHERE id = ${userId}`;
    for (const jobId of createdJobIds) {
      await sql`DELETE FROM job WHERE id = ${jobId}`;
    }
    await sql.end({ timeout: 5 });
  });

  async function seedJob(key: string, seenDaysAgo: number): Promise<string> {
    const rows = await sql`
      INSERT INTO job (title, title_norm, location, location_norm, remote, seniority,
                       description, description_hash, dedupe_key, last_seen_at, first_seen_at)
      VALUES (${`Posting ${key}`}, ${`posting ${key}`}, 'Jakarta', 'jakarta', true, 'mid',
              ${`${key} description`}, ${`hash-${key}-${runId}`}, ${`purge-${key}-${runId}`},
              ${daysAgo(seenDaysAgo)}, ${daysAgo(seenDaysAgo)})
      RETURNING id`;
    const jobId = rows[0]!.id as string;
    createdJobIds.push(jobId);
    return jobId;
  }

  it("deletes the expired rows and keeps the fresh ones", async () => {
    // The LLM cache: one entry is a month old, the other is from yesterday.
    await sql`
      INSERT INTO llm_cache (key, response, created_at)
      VALUES (${`stale-${runId}`}, ${sql.json({})}, ${daysAgo(60)})`;
    await sql`
      INSERT INTO llm_cache (key, response, created_at)
      VALUES (${`fresh-${runId}`}, ${sql.json({})}, ${daysAgo(1)})`;

    // The connector log: one run is old, the other is not.
    await sql`
      INSERT INTO connector_run (source, started_at, finished_at, records, status)
      VALUES (${`stale-${runId}`}, ${daysAgo(120)}, ${daysAgo(120)}, 1, 'ok')`;
    await sql`
      INSERT INTO connector_run (source, started_at, finished_at, records, status)
      VALUES (${`fresh-${runId}`}, ${daysAgo(10)}, ${daysAgo(10)}, 1, 'ok')`;

    // A tailored variant: one is a year old, the other is new.
    await sql`
      INSERT INTO cv_variant (master_cv_id, template, data, created_at)
      VALUES (${masterId}, 'ats-classic', ${sql.json({})}, ${daysAgo(400)})`;
    await sql`
      INSERT INTO cv_variant (master_cv_id, template, data, created_at)
      VALUES (${masterId}, 'ats-classic', ${sql.json({})}, ${daysAgo(10)})`;

    const result = await purgeExpiredData(sql, { dryRun: false, now: NOW });

    const cache = result.steps.find((step) => step.table === "llm_cache");
    expect(cache?.deleted).toBeGreaterThanOrEqual(1);
    const runs = result.steps.find((step) => step.table === "connector_run");
    expect(runs?.deleted).toBeGreaterThanOrEqual(1);
    const variants = result.steps.find((step) => step.table === "cv_variant");
    expect(variants?.deleted).toBeGreaterThanOrEqual(1);

    const left = await sql`
      SELECT key FROM llm_cache WHERE key LIKE ${`%${runId}`}`;
    expect(left.map((row) => row.key)).toEqual([`fresh-${runId}`]);

    const variantsLeft = await sql`
      SELECT id FROM cv_variant WHERE master_cv_id = ${masterId}`;
    expect(variantsLeft.length).toBe(1);
  });

  it("reports what it would do without deleting it", async () => {
    await sql`
      INSERT INTO llm_cache (key, response, created_at)
      VALUES (${`dryrun-${runId}`}, ${sql.json({})}, ${daysAgo(60)})`;

    const result = await purgeExpiredData(sql, { dryRun: true, now: NOW });
    expect(result.dryRun).toBe(true);
    const cache = result.steps.find((step) => step.table === "llm_cache");
    expect(cache?.deleted).toBeGreaterThanOrEqual(1);

    const left = await sql`SELECT key FROM llm_cache WHERE key = ${`dryrun-${runId}`}`;
    expect(left.length).toBe(1);

    await sql`DELETE FROM llm_cache WHERE key = ${`dryrun-${runId}`}`;
  });

  it("keeps a posting that the user still points at", async () => {
    const stale = await seedJob("stale", 400);
    const fresh = await seedJob("fresh", 10);
    const referenced = await seedJob("referenced", 400);

    // A match belongs to the user, so the posting it points at is their data
    // too — deleting the posting would delete the score with it.
    await sql`
      INSERT INTO match (job_id, master_cv_id, score, subscores, reasons, model)
      VALUES (${referenced}, ${masterId}, 70, ${sql.json({})}, ${sql.json([])}, 'deterministic-v1')`;

    const result = await purgeExpiredData(sql, { dryRun: false, now: NOW });
    const jobs = result.steps.find((step) => step.table === "job");
    // The stale posting without a user reference goes; the referenced one stays.
    expect(jobs?.deleted).toBeGreaterThanOrEqual(1);

    const left = await sql`SELECT id FROM job WHERE id IN (${stale}, ${fresh}, ${referenced})`;
    const ids = left.map((row) => row.id as string);
    expect(ids).not.toContain(stale);
    expect(ids).toContain(fresh);
    expect(ids).toContain(referenced);
  });

  it("collects the companies that no posting points at", async () => {
    const companies = await sql`
      INSERT INTO company (name, name_norm)
      VALUES (${`Orphan Co ${runId}`}, ${`orphan co ${runId}`}),
             (${`Kept Co ${runId}`}, ${`kept co ${runId}`})
      RETURNING id, name`;
    const orphan = companies[0]!.id as string;
    const kept = companies[1]!.id as string;

    // A posting that points at the second company. It has a match, so it is
    // not purged — and the company it points at stays with it.
    const rows = await sql`
      INSERT INTO job (title, title_norm, description, description_hash, dedupe_key,
                       company_id, last_seen_at, first_seen_at)
      VALUES ('Kept Job', 'kept job', 'description', ${`hash-kept-${runId}`},
              ${`purge-kept-${runId}`}, ${kept}, ${daysAgo(400)}, ${daysAgo(400)})
      RETURNING id`;
    const keptJobId = rows[0]!.id as string;
    createdJobIds.push(keptJobId);
    await sql`
      INSERT INTO match (job_id, master_cv_id, score, subscores, reasons, model)
      VALUES (${keptJobId}, ${masterId}, 70, ${sql.json({})}, ${sql.json([])}, 'deterministic-v1')`;

    const result = await purgeExpiredData(sql, { dryRun: false, now: NOW });
    const companyStep = result.steps.find((step) => step.table === "company");
    expect(companyStep?.deleted).toBeGreaterThanOrEqual(1);

    const left = await sql`SELECT id FROM company WHERE id IN (${orphan}, ${kept})`;
    const ids = left.map((row) => row.id as string);
    expect(ids).not.toContain(orphan);
    expect(ids).toContain(kept);
  });

  it("never touches the personal data of the user", async () => {
    await purgeExpiredData(sql, { dryRun: false, now: NOW });
    const masters = await sql`SELECT id FROM master_cv WHERE user_id = ${userId}`;
    expect(masters.length).toBe(1);
  });
});
