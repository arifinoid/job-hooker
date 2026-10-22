import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "@jh/db";
import { normalizeJob } from "@jh/core";
import { connectDb, ensureDefaultUser, persistJob, saveMasterCv } from "@jh/db";
import { clampBulkSize, dedupeJobIds, tailorMany } from "./bulk-tailor.ts";

describe("clampBulkSize", () => {
  it("keeps a usable size inside the range", () => {
    expect(clampBulkSize(5, 100)).toBe(5);
    expect(clampBulkSize(0, 100)).toBe(1);
    expect(clampBulkSize(-3, 100)).toBe(1);
    expect(clampBulkSize(500, 100)).toBe(100);
  });

  it("falls back to 1 for a size that is not a number", () => {
    expect(clampBulkSize(undefined, 100)).toBe(1);
    expect(clampBulkSize(Number.NaN, 100)).toBe(1);
  });
});

describe("dedupeJobIds", () => {
  it("removes duplicates and blanks but keeps the order", () => {
    expect(dedupeJobIds(["b", "a", "b", " ", "c"])).toEqual(["b", "a", "c"]);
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

dbDescribe("tailorMany", () => {
  let sql: Sql;
  let userId: string;
  const runId = crypto.randomUUID();
  const createdJobIds: string[] = [];
  let goodJobId = "";
  let secondGoodJobId = "";
  let brokenJobId = "";

  async function createJob(options: {
    key: string;
    title: string;
    description: string | null;
  }): Promise<string> {
    await persistJob(
      sql,
      normalizeJob({
        source: `test-${runId}`,
        sourceJobId: options.key,
        url: `https://example.com/${options.key}`,
        title: options.title,
        company: "Bulk Co",
        location: "Jakarta",
        remote: true,
        description: options.description ?? undefined,
      }),
    );
    const rows = (await sql`
      SELECT js.job_id FROM job_source js
      WHERE js.source = ${`test-${runId}`} AND js.source_job_id = ${options.key}`) as {
      job_id: string;
    }[];
    const jobId = rows[0]?.job_id ?? "";
    if (jobId) createdJobIds.push(jobId);
    return jobId;
  }

  beforeAll(async () => {
    sql = await connectDb();
    userId = await ensureDefaultUser(sql, `bulk-${runId}@local`);
    await saveMasterCv(sql, userId, masterCv(), "json_resume", {
      facts: [
        {
          kind: "experience",
          text: "Built services with TypeScript, Node.js and PostgreSQL.",
          entities: ["TypeScript", "Node.js", "PostgreSQL"],
          numbers: [],
          provenance: { role: "Engineer" },
        },
      ],
    });

    goodJobId = await createJob({
      key: "good",
      title: "Backend Engineer",
      description: "TypeScript Node.js PostgreSQL Redis",
    });
    secondGoodJobId = await createJob({
      key: "good-2",
      title: "Platform Engineer",
      description: "TypeScript Kubernetes PostgreSQL",
    });
    // A posting without a description cannot be tailored: there is no gap
    // report to build. It must fail on its own, not cancel the whole run.
    brokenJobId = await createJob({
      key: "broken",
      title: "Mystery Role",
      description: null,
    });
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

  it("tailors every posting and reports a failing one without cancelling the rest", async () => {
    const result = await tailorMany(sql, {
      userId,
      jobIds: [goodJobId, brokenJobId, secondGoodJobId],
      deterministicOnly: true,
    });

    expect(result.attempted).toBe(3);
    expect(result.succeeded).toBe(2);
    expect(result.failed).toBe(1);
    expect(result.skipped).toBe(0);

    const failed = result.items.find((item) => item.jobId === brokenJobId);
    expect(failed?.status).toBe("failed");
    expect(failed?.reason).toContain("no description");

    const ok = result.items.find((item) => item.jobId === goodJobId);
    expect(ok?.status).toBe("ok");
    expect(ok?.variantId).toBeTruthy();
    expect(ok?.coverageScore).not.toBeNull();
  });

  it("skips a posting that already has a variant, unless forced", async () => {
    const again = await tailorMany(sql, {
      userId,
      jobIds: [goodJobId],
      deterministicOnly: true,
    });
    expect(again.succeeded).toBe(0);
    expect(again.skipped).toBe(1);
    expect(again.items[0]?.status).toBe("skipped");
    expect(again.items[0]?.variantId).toBeTruthy();

    const forced = await tailorMany(sql, {
      userId,
      jobIds: [goodJobId],
      deterministicOnly: true,
      force: true,
    });
    expect(forced.succeeded).toBe(1);
    expect(forced.failed).toBe(0);
  });

  it("never tailors more postings than the cap allows", async () => {
    const result = await tailorMany(sql, {
      userId,
      jobIds: [goodJobId, secondGoodJobId, brokenJobId],
      limit: 2,
      deterministicOnly: true,
    });
    expect(result.requested).toBe(3);
    expect(result.attempted).toBe(2);
    expect(result.dropped).toBe(1);
  });

  it("takes the top of the shortlist when no explicit list is given", async () => {
    const result = await tailorMany(sql, {
      userId,
      top: 2,
      deterministicOnly: true,
    });
    expect(result.attempted).toBeGreaterThanOrEqual(1);
    expect(result.attempted).toBeLessThanOrEqual(2);
    expect(result.requested).toBe(2);
  });
});
