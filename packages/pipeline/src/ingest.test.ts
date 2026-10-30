import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Sql } from "@jh/db";
import type { JobQuery, RawJob } from "@jh/core";
import { normalizeJob } from "@jh/core";
import type { Connector, ConnectorContext } from "@jh/connectors";
import { parseIndeedJobs } from "@jh/connectors";
import {
  connectDb,
  ensureDefaultUser,
  getUserSettings,
  persistJob,
  saveUserSettings,
} from "@jh/db";
import { runIngest } from "./index.ts";

const dbDescribeRun = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

dbDescribeRun("runIngest query defaults", () => {
  let sql: Sql;
  let userId: string;
  let seenQuery: { keywords?: string[]; location?: string } | undefined;
  let original: { keywords: string[]; location: string; remote: boolean };

  beforeAll(async () => {
    sql = await connectDb();
    userId = await ensureDefaultUser(sql);
    original = (await getUserSettings(sql, userId)).searchDefaults;
  });

  afterAll(async () => {
    if (userId) await saveUserSettings(sql, userId, { searchDefaults: original });
    await sql.end({ timeout: 5 });
  });

  it("uses the saved search defaults when no keyword is given", async () => {
    await saveUserSettings(sql, userId, {
      searchDefaults: { keywords: ["data engineer"], location: "", remote: false },
    });
    const probe: Connector = {
      id: "probe",
      meta: { kind: "html", requiresImpersonate: false, expectedMinRecords: 1, rateLimit: { rps: 1 } },
      async *fetchJobs(_ctx: ConnectorContext, query: JobQuery) {
        seenQuery = { keywords: query.keywords, location: query.location };
        yield sampleJob;
      },
    };
    await runIngest(sql, [probe], { dryRun: true, query: { keywords: [] } });
    expect(seenQuery?.keywords).toEqual(["data engineer"]);
  });
});

function fakeConnector(options: {
  id: string;
  jobs?: RawJob[];
  expectedMinRecords?: number;
  error?: string;
}): Connector {
  return {
    id: options.id,
    meta: {
      kind: "html",
      requiresImpersonate: false,
      expectedMinRecords: options.expectedMinRecords ?? 1,
      rateLimit: { rps: 1 },
    },
    async *fetchJobs() {
      if (options.error) throw new Error(options.error);
      for (const job of options.jobs ?? []) yield job;
    },
  };
}

const sampleJob: RawJob = {
  source: "sample",
  sourceJobId: "s1",
  url: "https://example.com/s1",
  title: "Backend Engineer",
  company: "Sample Co",
  location: "Jakarta",
};

describe("runIngest status", () => {
  it("records a source without records as degraded, not failed", async () => {
    const report = await runIngest(undefined, [fakeConnector({ id: "empty" })], { dryRun: true });
    const summary = report.summaries[0]!;
    expect(summary.status).toBe("degraded");
    expect(summary.records).toBe(0);
    expect(summary.error).toContain("0 records");
  });

  it("records a source below the expected minimum as degraded", async () => {
    const report = await runIngest(
      undefined,
      [fakeConnector({ id: "thin", jobs: [sampleJob], expectedMinRecords: 5 })],
      { dryRun: true },
    );
    expect(report.summaries[0]!.status).toBe("degraded");
    expect(report.summaries[0]!.records).toBe(1);
  });

  it("does not call a small --limit degraded", async () => {
    const report = await runIngest(
      undefined,
      [fakeConnector({ id: "small-limit", jobs: [sampleJob], expectedMinRecords: 5 })],
      { dryRun: true, query: { limit: 1 } },
    );
    expect(report.summaries[0]!.status).toBe("ok");
  });

  it("records a source that errors as failed", async () => {
    const report = await runIngest(
      undefined,
      [fakeConnector({ id: "broken", error: "connection reset" })],
      { dryRun: true },
    );
    const summary = report.summaries[0]!;
    expect(summary.status).toBe("failed");
    expect(summary.error).toContain("connection reset");
  });

  it("records a healthy source as ok", async () => {
    const report = await runIngest(
      undefined,
      [fakeConnector({ id: "healthy", jobs: [sampleJob], expectedMinRecords: 1 })],
      { dryRun: true },
    );
    expect(report.summaries[0]!.status).toBe("ok");
  });
});

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

dbDescribe("cross-source dedupe", () => {
  const FIXTURE = join(import.meta.dir, "../../connectors/src/fixtures/indeed-search.html");
  let sql: Sql;
  let jobId = "";

  beforeAll(async () => {
    sql = await connectDb();
    const html = readFileSync(FIXTURE, "utf8");
    const [posting] = parseIndeedJobs(html, { host: "id.indeed.com" });
    if (!posting) throw new Error("the Indeed fixture must contain a posting");

    const outcome = await persistJob(sql, normalizeJob(posting));
    expect(outcome).toBe("inserted");

    const rows = await sql`
      SELECT job_id FROM job_source WHERE source = 'indeed' AND source_job_id = ${posting.sourceJobId}`;
    jobId = rows[0]!.job_id as string;

    // The same posting, seen on another board: same company, title and location.
    await persistJob(
      sql,
      normalizeJob({
        source: "other-board",
        sourceJobId: "other-1",
        url: "https://example.com/other-1",
        title: posting.title,
        company: posting.company,
        location: posting.location,
      }),
    );
  });

  afterAll(async () => {
    if (sql && jobId) {
      await sql`DELETE FROM job WHERE id = ${jobId}`;
      await sql`DELETE FROM company WHERE name_norm = 'acme corp'`;
      await sql.end({ timeout: 5 });
    }
  });

  it("keeps one job and one job_source row per board", async () => {
    const jobs = await sql`SELECT id FROM job WHERE id = ${jobId}`;
    expect(jobs).toHaveLength(1);

    const sources = await sql`
      SELECT source FROM job_source WHERE job_id = ${jobId} ORDER BY source`;
    expect(sources.map((row) => row.source)).toEqual(["indeed", "other-board"]);
  });
});
