import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { connectDb, ensureDefaultUser, type Sql } from "@jh/db";
import { countApplications, listApplications } from "./index.ts";

/**
 * Scoping regression: the list and the count must agree, and a user must never
 * see an application owned by someone else. Ownership is derived from the CV
 * (variant or match) because `application.user_id` does not exist yet (JH-077).
 */
const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

dbDescribe("application scoping", () => {
  const runId = crypto.randomUUID().slice(0, 8);
  let sql: Sql;
  let owner: string;
  let stranger: string;
  let ownerJob: string;
  let strangerJob: string;
  let legacyJob: string;

  async function job(title: string): Promise<string> {
    const rows = await sql`
      INSERT INTO job (title, title_norm, description, description_hash, dedupe_key)
      VALUES (${title}, ${title.toLowerCase()}, ${`${title} description`},
              ${`hash-${title}-${runId}`}, ${`${title}-${runId}`})
      RETURNING id`;
    return rows[0]!.id as string;
  }

  async function masterCv(userId: string): Promise<string> {
    const rows = await sql`
      INSERT INTO master_cv (user_id, source_kind, data)
      VALUES (${userId}, 'json_resume', ${sql.json({ contact: { name: `CV ${runId}` } })})
      RETURNING id`;
    return rows[0]!.id as string;
  }

  beforeAll(async () => {
    sql = await connectDb();
    owner = await ensureDefaultUser(sql, `scope-owner-${runId}@local`);
    stranger = await ensureDefaultUser(sql, `scope-stranger-${runId}@local`);

    ownerJob = await job(`Owner role ${runId}`);
    strangerJob = await job(`Stranger role ${runId}`);
    legacyJob = await job(`Legacy role ${runId}`);

    const ownerCv = await masterCv(owner);
    const strangerCv = await masterCv(stranger);

    const ownerMatch = await sql`
      INSERT INTO match (job_id, master_cv_id, score) VALUES (${ownerJob}, ${ownerCv}, 0.9)
      RETURNING id`;
    const strangerMatch = await sql`
      INSERT INTO match (job_id, master_cv_id, score) VALUES (${strangerJob}, ${strangerCv}, 0.9)
      RETURNING id`;

    await sql`
      INSERT INTO application (job_id, match_id) VALUES (${ownerJob}, ${ownerMatch[0]!.id})`;
    await sql`
      INSERT INTO application (job_id, match_id) VALUES (${strangerJob}, ${strangerMatch[0]!.id})`;
    // A row created before ownership tracking: no match, no variant.
    await sql`INSERT INTO application (job_id) VALUES (${legacyJob})`;
  });

  afterAll(async () => {
    if (!sql) return;
    await sql`DELETE FROM job WHERE id IN (${ownerJob}, ${strangerJob}, ${legacyJob})`;
    await sql`DELETE FROM app_user WHERE id IN (${owner}, ${stranger})`;
    await sql.end({ timeout: 5 });
  });

  it("lists only the caller's applications plus ownerless legacy rows", async () => {
    const apps = await listApplications(sql, { userId: owner, limit: 50 });
    const jobIds = apps.map((app) => app.jobId);

    expect(jobIds).toContain(ownerJob);
    expect(jobIds).toContain(legacyJob);
    expect(jobIds).not.toContain(strangerJob);
  });

  it("counts exactly what the list returns", async () => {
    const apps = await listApplications(sql, { userId: owner, limit: 50 });
    const total = await countApplications(sql, { userId: owner });
    expect(total).toBe(apps.length);
  });
});
