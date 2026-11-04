import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { descriptionHash, normalizeJob } from "@jh/core";
import type { RawJob } from "@jh/core";
import { connectDb, persistJob, type Sql } from "./index.ts";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

dbDescribe("persistJob on an existing posting", () => {
  let sql: Sql;
  let jobId = "";

  const posting = (description?: string): RawJob => ({
    source: "persist-test",
    sourceJobId: "p1",
    url: "https://example.com/p1",
    title: "Platform Engineer",
    company: "Persist Test Co",
    location: "Remote",
    description,
  });

  beforeAll(async () => {
    sql = await connectDb();
    await persistJob(sql, normalizeJob(posting()));
    const rows = await sql`
      SELECT job_id FROM job_source
      WHERE source = 'persist-test' AND source_job_id = 'p1'`;
    jobId = rows[0]!.job_id as string;
  });

  afterAll(async () => {
    if (sql) {
      if (jobId) await sql`DELETE FROM job WHERE id = ${jobId}`;
      await sql`DELETE FROM company WHERE name_norm = 'persist test co'`;
      await sql.end({ timeout: 5 });
    }
  });

  it("fills a description the row did not have", async () => {
    const outcome = await persistJob(
      sql,
      normalizeJob(posting("We run Kubernetes and PostgreSQL.")),
    );
    expect(outcome).toBe("merged");

    const [row] = await sql`SELECT description, description_hash FROM job WHERE id = ${jobId}`;
    expect(row!.description).toBe("We run Kubernetes and PostgreSQL.");
    expect(row!.description_hash).toBe(descriptionHash("We run Kubernetes and PostgreSQL."));
  });

  it("keeps the description it already has", async () => {
    await persistJob(sql, normalizeJob(posting("A shorter text from another board.")));

    const [row] = await sql`SELECT description FROM job WHERE id = ${jobId}`;
    expect(row!.description).toBe("We run Kubernetes and PostgreSQL.");
  });

  it("does not clear a description when the source stops sending one", async () => {
    await persistJob(sql, normalizeJob(posting()));

    const [row] = await sql`SELECT description FROM job WHERE id = ${jobId}`;
    expect(row!.description).toBe("We run Kubernetes and PostgreSQL.");
  });
});
