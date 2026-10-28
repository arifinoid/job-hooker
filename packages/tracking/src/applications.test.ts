import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { connectDb, ensureDefaultUser, type Sql } from "@jh/db";
import {
  decodeApplicationCursor,
  encodeApplicationCursor,
  listApplications,
  listApplicationsPage,
  type ApplicationCursor,
} from "./index.ts";

describe("application cursor", () => {
  it("round-trips a position", () => {
    const cursor = { updatedAt: "2026-10-28T10:00:00.000Z", id: crypto.randomUUID() };
    expect(decodeApplicationCursor(encodeApplicationCursor(cursor))).toEqual(cursor);
  });

  it("rejects anything it did not produce", () => {
    expect(decodeApplicationCursor("not-a-cursor")).toBeNull();
    expect(decodeApplicationCursor(Buffer.from("{}").toString("base64url"))).toBeNull();
    expect(
      decodeApplicationCursor(Buffer.from(JSON.stringify({ u: "nope", i: "x" })).toString("base64url")),
    ).toBeNull();
  });
});

/**
 * Scoping and keyset pagination, against a real database.
 * Ownership is derived from the CV (variant or match) because
 * `application.user_id` does not exist yet (JH-077).
 */
const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

dbDescribe("applications", () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const createdJobs: string[] = [];
  /** Jobs whose application the owner must see; the stranger's job is not one. */
  const ownerVisibleJobs: string[] = [];
  let sql: Sql;
  let owner: string;
  let stranger: string;
  let ownerJob: string;
  let strangerJob: string;
  let legacyJob: string;
  let pagedRows = 0;

  async function job(title: string): Promise<string> {
    const rows = await sql`
      INSERT INTO job (title, title_norm, description, description_hash, dedupe_key)
      VALUES (${title}, ${title.toLowerCase()}, ${`${title} description`},
              ${`hash-${title}-${runId}`}, ${`${title}-${runId}`})
      RETURNING id`;
    const id = rows[0]!.id as string;
    createdJobs.push(id);
    return id;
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
    ownerVisibleJobs.push(ownerJob, legacyJob);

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

    // 25 more rows for the owner. They share one updated_at value, which is the
    // case the id tiebreaker exists for.
    for (let i = 0; i < 25; i++) {
      const jobId = await job(`Paged role ${i} ${runId}`);
      ownerVisibleJobs.push(jobId);
      const match = await sql`
        INSERT INTO match (job_id, master_cv_id, score) VALUES (${jobId}, ${ownerCv}, 0.5)
        RETURNING id`;
      await sql`
        INSERT INTO application (job_id, match_id) VALUES (${jobId}, ${match[0]!.id})`;
    }
  });

  afterAll(async () => {
    if (!sql) return;
    await sql`DELETE FROM job WHERE id = ANY(${createdJobs}::uuid[])`;
    await sql`DELETE FROM app_user WHERE id IN (${owner}, ${stranger})`;
    await sql.end({ timeout: 5 });
  });

  it("lists only the caller's applications plus ownerless legacy rows", async () => {
    const apps = await listApplications(sql, { userId: owner, limit: 100 });
    const jobIds = apps.map((app) => app.jobId);

    expect(jobIds).toContain(ownerJob);
    expect(jobIds).toContain(legacyJob);
    expect(jobIds).not.toContain(strangerJob);
  });

  it("pages through every row exactly once when updated_at ties", async () => {
    const seen: string[] = [];
    const seenJobs: string[] = [];
    let cursor: ApplicationCursor | undefined;
    let pages = 0;

    for (;;) {
      const page = await listApplicationsPage(sql, { userId: owner, limit: 10, cursor });
      pages++;
      seen.push(...page.items.map((app) => app.applicationId));
      seenJobs.push(...page.items.map((app) => app.jobId));
      if (!page.nextCursor) break;
      const decoded = decodeApplicationCursor(page.nextCursor);
      if (!decoded) throw new Error("the server returned an undecodable cursor");
      cursor = decoded;
      if (pages > 10) throw new Error("pagination did not terminate");
    }

    // The database may already hold ownerless rows from earlier work, so assert
    // on this test's fixtures instead of an absolute count.
    expect(new Set(seen).size).toBe(seen.length);
    for (const jobId of ownerVisibleJobs) {
      expect(seenJobs.filter((id) => id === jobId)).toHaveLength(1);
    }
    expect(pages).toBeGreaterThanOrEqual(3);
    pagedRows = seen.length;
  });

  it("returns no cursor when the page is the last one", async () => {
    const page = await listApplicationsPage(sql, { userId: owner, limit: 100 });
    expect(page.items.length).toBe(pagedRows);
    expect(page.nextCursor).toBeNull();
  });
});
