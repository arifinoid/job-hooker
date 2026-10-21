import { describe, expect, it } from "bun:test";
import type { Sql } from "@jh/db";
import { searchJobs } from "./index.ts";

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

describe("searchJobs hybrid", () => {
  it("uses cosine similarity when a query embedding is available", async () => {
    const { sql, calls } = fakeSql();
    await searchJobs(sql, {
      query: "typescript",
      limit: 5,
      queryEmbedding: [0.1, 0.2, 0.3],
    });

    const { query, params } = calls[0]!;
    expect(query).toContain("LEFT JOIN job_embedding");
    expect(query).toContain("<=>");
    expect(query).toContain("AS similarity");
    expect(params).toEqual(["typescript", "[0.1,0.2,0.3]", 5]);
  });

  it("falls back to FTS without a query embedding", async () => {
    const { sql, calls } = fakeSql();
    await searchJobs(sql, { query: "typescript", limit: 5, queryEmbedding: null });

    const { query, params } = calls[0]!;
    expect(query).not.toContain("job_embedding");
    expect(query).toContain("plainto_tsquery");
    expect(query).toContain("NULL::real AS similarity");
    expect(params).toEqual(["typescript", 5]);
  });

  it("empty query can still browse without FTS/embedding", async () => {
    const { sql, calls } = fakeSql();
    await searchJobs(sql, { query: "", remote: true, queryEmbedding: null });

    const { query, params } = calls[0]!;
    expect(query).not.toContain("plainto_tsquery");
    expect(query).not.toContain("job_embedding");
    expect(params).toEqual([true, 20]);
  });
});
