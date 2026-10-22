import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "@jh/db";
import { normalizeJob } from "@jh/core";
import { connectDb, ensureDefaultUser, persistJob, saveMasterCv } from "@jh/db";
import { applyMany, clampApplySize, dedupeApplyJobIds } from "./bulk-apply.ts";

describe("clampApplySize", () => {
  it("keeps a usable size inside the range", () => {
    expect(clampApplySize(5, 100)).toBe(5);
    expect(clampApplySize(0, 100)).toBe(1);
    expect(clampApplySize(-3, 100)).toBe(1);
    expect(clampApplySize(500, 100)).toBe(100);
  });

  it("falls back to 1 for a size that is not a number", () => {
    expect(clampApplySize(undefined, 100)).toBe(1);
    expect(clampApplySize(Number.NaN, 100)).toBe(1);
  });
});

describe("dedupeApplyJobIds", () => {
  it("removes duplicates and blanks but keeps the order", () => {
    expect(dedupeApplyJobIds(["b", "a", "b", " ", "c"])).toEqual(["b", "a", "c"]);
  });
});

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

function masterCv() {
  return {
    contact: { name: "Dev Example", email: "dev@example.com", links: [] },
    summary: "Backend engineer with TypeScript and PostgreSQL experience.",
    experience: [
      {
        company: "Acme",
        title: "Engineer",
        bullets: ["Built services with TypeScript, Node.js and PostgreSQL."],
      },
    ],
    education: [{ institution: "Univ" }],
    skills: ["TypeScript", "Node.js", "PostgreSQL", "Redis"],
    projects: [],
    certifications: [],
    meta: {
      parsedAt: new Date().toISOString(),
      parserVersion: "test",
      sourceKind: "json_resume",
    },
  };
}

dbDescribe("applyMany", () => {
  let sql: Sql;
  let userId: string;
  const runId = crypto.randomUUID();
  const createdJobIds: string[] = [];

  async function createJob(key: string, title: string): Promise<string> {
    await persistJob(
      sql,
      normalizeJob({
        source: `test-${runId}`,
        sourceJobId: key,
        url: `https://example.com/${key}`,
        title,
        company: "Apply Co",
        location: "Jakarta",
        remote: true,
        description: "TypeScript Node.js PostgreSQL",
      }),
    );
    const rows = (await sql`
      SELECT js.job_id FROM job_source js
      WHERE js.source = ${`test-${runId}`} AND js.source_job_id = ${key}`) as {
      job_id: string;
    }[];
    const jobId = rows[0]?.job_id ?? "";
    if (jobId) createdJobIds.push(jobId);
    return jobId;
  }

  beforeAll(async () => {
    sql = await connectDb();
    userId = await ensureDefaultUser(sql, `apply-${runId}@local`);
    await saveMasterCv(sql, userId, masterCv(), "json_resume", { facts: [] });
    await createJob("one", "Backend Engineer");
    await createJob("two", "Platform Engineer");
    await createJob("three", "Data Engineer");
  });

  afterAll(async () => {
    if (sql && userId) {
      await sql`DELETE FROM app_user WHERE id = ${userId}`;
      for (const jobId of createdJobIds) {
        await sql`DELETE FROM job WHERE id = ${jobId}`;
      }
      await sql.end({ timeout: 5 });
    }
  });

  it("records one application per posting without opening a browser", async () => {
    const result = await applyMany(sql, { userId, jobIds: createdJobIds.slice(0, 3) });

    expect(result.attempted).toBe(3);
    expect(result.created).toBe(3);
    expect(result.existing).toBe(0);
    expect(result.failed).toBe(0);

    const rows = await sql`
      SELECT a.id, a.status, j.id AS job_id
      FROM application a JOIN job j ON j.id = a.job_id
      WHERE a.job_id = ANY(${createdJobIds.slice(0, 3)}::uuid[])`;
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.status).toBe("found");
    }
  });

  it("leaves an existing application alone when the run is repeated", async () => {
    const again = await applyMany(sql, { userId, jobIds: createdJobIds.slice(0, 3) });

    expect(again.created).toBe(0);
    expect(again.existing).toBe(3);
    expect(again.failed).toBe(0);

    const rows = await sql`
      SELECT id FROM application WHERE job_id = ANY(${createdJobIds.slice(0, 3)}::uuid[])`;
    expect(rows).toHaveLength(3);
  });

  it("never records more postings than the cap allows", async () => {
    const result = await applyMany(sql, { userId, jobIds: createdJobIds, limit: 2 });
    expect(result.requested).toBe(3);
    expect(result.attempted).toBe(2);
    expect(result.dropped).toBe(1);
  });

  it("takes the top of the shortlist when no explicit list is given", async () => {
    const result = await applyMany(sql, { userId, top: 2 });
    expect(result.requested).toBe(2);
    expect(result.attempted).toBeLessThanOrEqual(2);
  });
});
