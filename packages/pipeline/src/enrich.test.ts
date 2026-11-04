import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { normalizeJob } from "@jh/core";
import { connectDb, persistJob, type Sql } from "@jh/db";
import { drainEnrichment, embeddingText, keywordRows } from "./enrich.ts";

describe("keywordRows", () => {
  it("extracts keywords from a job description", () => {
    const rows = keywordRows(
      "Backend Engineer",
      "We need TypeScript, PostgreSQL, and Redis. Kubernetes is a plus.",
    );

    expect(rows.length).toBeGreaterThan(0);
    const terms = rows.map((row) => row.termNorm);
    expect(terms).toContain("typescript");
    expect(terms).toContain("postgresql");
    expect(rows.every((row) => row.method === "keyword-extractor")).toBe(true);
  });

  it("returns no rows for an empty description", () => {
    expect(keywordRows("Engineer", null)).toEqual([]);
    expect(keywordRows("Engineer", "   ")).toEqual([]);
  });
});

describe("embeddingText", () => {
  it("keeps the whole title and only the opening of the description", () => {
    const title = "Senior Backend Engineer, Payments Platform";
    const body = "x".repeat(5_000);
    const text = embeddingText(title, body);

    expect(text.startsWith(title)).toBe(true);
    // 2,000 characters of description plus the title and the blank line.
    expect(text.length).toBe(title.length + 2 + 2_000);
  });

  it("does not truncate the title to make room for the description", () => {
    const title = "Staff".padEnd(300, " Engineer");
    const text = embeddingText(title, "y".repeat(5_000));

    expect(text.startsWith(title)).toBe(true);
  });

  it("copes with a missing title or description", () => {
    expect(embeddingText(null, null)).toBe("");
    expect(embeddingText("Engineer", null)).toBe("Engineer");
    expect(embeddingText(null, "Build things")).toBe("Build things");
  });
});

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

dbDescribe("drainEnrichment", () => {
  let sql: Sql;
  let embedFlag: string | undefined;
  const ids: string[] = [];

  // 2099 keeps the fixture rows at the head of the queue whatever else the DB holds.
  // A distinct company per row: persistJob dedupes on company + title + location,
  // and three identical postings would collapse into one job.
  const seed = async (sourceJobId: string, description: string, lastSeenAt: string) => {
    await persistJob(
      sql,
      normalizeJob({
        source: "enrich-test",
        sourceJobId,
        url: `https://example.com/${sourceJobId}`,
        title: "Backend Engineer",
        company: `Enrich Test ${sourceJobId}`,
        location: "Remote",
        description,
      }),
    );
    const rows = await sql`
      SELECT job_id FROM job_source
      WHERE source = 'enrich-test' AND source_job_id = ${sourceJobId}`;
    const id = rows[0]!.job_id as string;
    ids.push(id);
    await sql`UPDATE job SET last_seen_at = ${lastSeenAt}::timestamptz WHERE id = ${id}`;
    return id;
  };

  beforeAll(async () => {
    sql = await connectDb();
    // Keyword extraction is local; embeddings would mean a network call per test.
    embedFlag = process.env.LLM_EMBED_ENABLED;
    process.env.LLM_EMBED_ENABLED = "0";

    await seed(
      "keyword-newest",
      "We need TypeScript, PostgreSQL and Redis. Kubernetes is a plus.",
      "2099-01-01T00:00:03Z",
    );
    await seed("keyword-none", "...", "2099-01-01T00:00:02Z");
    await seed(
      "keyword-oldest",
      "Go, gRPC and Terraform. Experience with Kafka is welcome.",
      "2099-01-01T00:00:01Z",
    );
  });

  afterAll(async () => {
    if (embedFlag === undefined) delete process.env.LLM_EMBED_ENABLED;
    else process.env.LLM_EMBED_ENABLED = embedFlag;
    if (sql) {
      if (ids.length > 0) await sql`DELETE FROM job WHERE id = ANY(${ids}::uuid[])`;
      await sql`DELETE FROM company WHERE name_norm LIKE 'enrich test %'`;
      await sql.end({ timeout: 5 });
    }
  });

  it("walks past a posting that yields no keywords instead of retrying it forever", async () => {
    const result = await drainEnrichment(sql, { batchSize: 1, maxJobs: 3 });

    expect(result.batches).toBe(3);
    expect(result.jobsProcessed).toBe(2);
    expect(result.jobsSkipped).toBe(1);
    expect(result.remaining).toBe(1);

    const rows = await sql`
      SELECT job_id, term_norm FROM job_keyword WHERE job_id = ANY(${ids}::uuid[])`;
    const terms = (id: string) =>
      rows.filter((row) => row.job_id === id).map((row) => row.term_norm as string);

    expect(terms(ids[0]!)).toContain("typescript");
    expect(terms(ids[2]!)).toContain("terraform");
    expect(terms(ids[1]!)).toEqual([]);
  });

  it("leaves an enriched posting out of the next pass", async () => {
    const result = await drainEnrichment(sql, { batchSize: 1, maxJobs: 1 });

    expect(result.batches).toBe(1);
    expect(result.jobsProcessed).toBe(0);
    expect(result.jobsSkipped).toBe(1);
  });
});
