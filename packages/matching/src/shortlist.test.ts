import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "@jh/db";
import { normalizeJob } from "@jh/core";
import { connectDb, ensureDefaultUser, persistJob, saveMasterCv } from "@jh/db";
import {
  compareShortlistItems,
  shortlistForCv,
  type ShortlistItem,
} from "./index.ts";

function item(title: string, score: number, rank = 0): ShortlistItem {
  return {
    jobId: title,
    title,
    company: null,
    location: null,
    seniority: null,
    remote: null,
    description: null,
    rank,
    source: null,
    url: null,
    coverage: { score: 0, mustHaveScore: 0, items: [] },
    match: {
      matchId: title,
      masterCvId: "master",
      score,
      subscores: { skill: 0, seniority: 0, location: 0, recency: 0 },
      reasons: [],
      model: "deterministic-v1",
      computedAt: new Date().toISOString(),
      feedback: null,
    },
  };
}

describe("compareShortlistItems", () => {
  it("puts the best match first, whatever the search rank says", () => {
    const items = [item("low", 30, 9), item("high", 90, 0.1)];
    expect([...items].sort(compareShortlistItems).map((i) => i.title)).toEqual([
      "high",
      "low",
    ]);
  });

  it("breaks a score tie by search rank, then by title", () => {
    const items = [item("beta", 70, 0.2), item("alpha", 70, 0.9), item("gamma", 70, 0.2)];
    const sorted = [...items].sort(compareShortlistItems).map((i) => i.title);
    // Same score and rank → alphabetical, so the order never wobbles.
    expect(sorted).toEqual(["alpha", "beta", "gamma"]);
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

dbDescribe("shortlistForCv", () => {
  let sql: Sql;
  let userId: string;
  const runId = crypto.randomUUID();
  const createdJobIds: string[] = [];
  let bestJobId = "";
  let middleJobId = "";
  let worstJobId = "";

  async function createJob(options: {
    key: string;
    title: string;
    company: string;
    location: string;
    description: string;
  }): Promise<string> {
    await persistJob(
      sql,
      normalizeJob({
        source: `test-${runId}`,
        sourceJobId: options.key,
        url: `https://example.com/${options.key}`,
        title: options.title,
        company: options.company,
        location: options.location,
        remote: true,
        description: options.description,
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
    userId = await ensureDefaultUser(sql, `shortlist-${runId}@local`);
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

    // Every keyword in the first posting is in the CV, the last one has none.
    bestJobId = await createJob({
      key: "best",
      title: "Backend Engineer",
      company: "Best Co",
      location: "Jakarta",
      description: "TypeScript Node.js PostgreSQL",
    });
    middleJobId = await createJob({
      key: "middle",
      title: "Backend Engineer",
      company: "Middle Co",
      location: "Jakarta",
      description: "TypeScript Kubernetes",
    });
    worstJobId = await createJob({
      key: "worst",
      title: "Backend Engineer",
      company: "Worst Co",
      location: "Jakarta",
      description: "Java Kubernetes Terraform",
    });

    // The worst match is the newest posting: before this task the shortlist was
    // ordered by search rank, so it would have come first.
    await sql`UPDATE job SET first_seen_at = now() - interval '1 minute' WHERE id = ${bestJobId}`;
    await sql`UPDATE job SET first_seen_at = now() - interval '2 minutes' WHERE id = ${middleJobId}`;
    await sql`UPDATE job SET first_seen_at = now() WHERE id = ${worstJobId}`;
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

  it("orders the shortlist by match score, best first", async () => {
    const results = await shortlistForCv(sql, userId, { query: "", limit: 10 });

    expect(results.length).toBeGreaterThanOrEqual(3);
    // The whole list comes back ordered by score, best first.
    const scores = results.map((r) => r.match.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);

    // And among this run's postings the best match comes first — the worst
    // one is the newest posting, so a search-rank order would have put it first.
    const own = results.filter((r) => createdJobIds.includes(r.jobId));
    expect(own.map((r) => r.jobId)).toEqual([bestJobId, middleJobId, worstJobId]);
  });

  it("keeps dismissed jobs out of the shortlist", async () => {
    await sql`
      INSERT INTO match (job_id, master_cv_id, score, feedback)
      SELECT j.id, m.id, 50, 'dismissed'
      FROM job j, master_cv m
      WHERE j.id = ${worstJobId} AND m.user_id = ${userId}
      ON CONFLICT (job_id, master_cv_id) DO UPDATE SET feedback = 'dismissed'`;

    const results = await shortlistForCv(sql, userId, { query: "", limit: 10 });
    expect(results.map((r) => r.jobId)).not.toContain(worstJobId);
  });

  it("filters by location", async () => {
    const berlinJobId = await createJob({
      key: "berlin",
      title: "Backend Engineer",
      company: "Berlin Co",
      location: "Berlin",
      description: "TypeScript PostgreSQL",
    });

    const results = await shortlistForCv(sql, userId, {
      query: "",
      limit: 10,
      location: "Berlin",
    });
    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(results.every((r) => r.location === "Berlin")).toBe(true);
    expect(results.map((r) => r.jobId)).toContain(berlinJobId);
  });

  it("returns at most `limit` items even when more candidates were scored", async () => {
    const results = await shortlistForCv(sql, userId, { query: "", limit: 1 });
    expect(results.length).toBe(1);
  });
});
