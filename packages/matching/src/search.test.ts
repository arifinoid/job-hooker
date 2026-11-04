import { describe, expect, it } from "bun:test";
import type { Sql } from "@jh/db";
import {
  decodeSearchCursor,
  encodeSearchCursor,
  searchJobs,
  searchJobsPage,
} from "./index.ts";

function fakeSql() {
  const calls: { query: string; params: unknown[] }[] = [];
  const sql = {
    unsafe: async (query: string, params: unknown[]) => {
      calls.push({ query, params });
      return [];
    },
  } as unknown as Sql;
  return { sql, calls };
}

describe("search cursor", () => {
  it("round-trips a position", () => {
    const cursor = { score: 0.42, jobId: "5b30f21c-a123-43a5-b919-0ddf4b4fc1f8" };
    expect(decodeSearchCursor(encodeSearchCursor(cursor))).toEqual(cursor);
  });

  it("rejects anything it did not produce", () => {
    expect(decodeSearchCursor("not-a-cursor")).toBeNull();
    expect(decodeSearchCursor(Buffer.from(JSON.stringify({ s: "x", i: "y" })).toString("base64url"))).toBeNull();
    expect(decodeSearchCursor(Buffer.from(JSON.stringify({ s: 1 })).toString("base64url"))).toBeNull();
  });
});

describe("searchJobs hybrid", () => {
  it("uses cosine similarity when a query embedding is available", async () => {
    const { sql, calls } = fakeSql();
    await searchJobs(sql, {
      query: "typescript",
      limit: 5,
      queryEmbedding: [0.1, 0.2, 0.3],
    });

    // The last call is the page itself; earlier ones measure the best lexical
    // score so both signals share a scale.
    const { query, params } = calls.at(-1)!;
    expect(query).toContain("LEFT JOIN job_embedding");
    expect(query).toContain("<=>");
    expect(query).toContain("AS similarity");
    // One extra row is fetched to know whether another page exists.
    expect(params).toEqual(["typescript", "[0.1,0.2,0.3]", 6]);
  });

  it("falls back to FTS without a query embedding", async () => {
    const { sql, calls } = fakeSql();
    await searchJobs(sql, { query: "typescript", limit: 5, queryEmbedding: null });

    const { query, params } = calls.at(-1)!;
    expect(query).not.toContain("job_embedding");
    expect(query).toContain("plainto_tsquery");
    expect(query).toContain("NULL::real AS similarity");
    expect(params).toEqual(["typescript", 6]);
  });

  it("pages from a cursor with a row comparison on (relevance, id)", async () => {
    const { sql, calls } = fakeSql();
    await searchJobsPage(sql, {
      query: "typescript",
      limit: 5,
      queryEmbedding: null,
      cursor: { score: 0.42, jobId: "5b30f21c-a123-43a5-b919-0ddf4b4fc1f8" },
    });

    const { query, params } = calls.at(-1)!;
    expect(query).toContain("::real");
    expect(query).toContain("::uuid");
    expect(query).toContain("ORDER BY COALESCE(");
    expect(query).toContain("j.id DESC");
    expect(params).toEqual(["typescript", 0.42, "5b30f21c-a123-43a5-b919-0ddf4b4fc1f8", 6]);
  });

  it("empty query can still browse without FTS/embedding", async () => {
    const { sql, calls } = fakeSql();
    await searchJobs(sql, { query: "", remote: true, queryEmbedding: null });

    const { query, params } = calls.at(-1)!;
    expect(query).not.toContain("plainto_tsquery");
    expect(query).not.toContain("job_embedding");
    expect(params).toEqual([true, 21]);
  });
});
