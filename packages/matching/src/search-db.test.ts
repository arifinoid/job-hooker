import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "@jh/db";
import { connectDb } from "@jh/db";
import { decodeSearchCursor, searchJobsPage } from "./index.ts";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

dbDescribe("searchJobsPage keyset", () => {
  let sql: Sql;

  beforeAll(async () => {
    sql = await connectDb();
  });

  afterAll(async () => {
    if (sql) await sql.end({ timeout: 5 });
  });

  it("walks the result set without repeating a row", async () => {
    const first = await searchJobsPage(sql, { query: "engineer", limit: 5, queryEmbedding: null });
    if (first.items.length === 0) return; // empty database: nothing to page through

    const second = first.nextCursor
      ? await searchJobsPage(sql, {
          query: "engineer",
          limit: 5,
          queryEmbedding: null,
          cursor: decodeSearchCursor(first.nextCursor) ?? undefined,
        })
      : { items: [], nextCursor: null };

    const firstIds = first.items.map((item) => item.jobId);
    const secondIds = second.items.map((item) => item.jobId);
    expect(firstIds.filter((id) => secondIds.includes(id))).toEqual([]);
    expect(new Set(firstIds).size).toBe(firstIds.length);
  });

  it("returns the same first page for the same query", async () => {
    const a = await searchJobsPage(sql, { query: "engineer", limit: 5, queryEmbedding: null });
    const b = await searchJobsPage(sql, { query: "engineer", limit: 5, queryEmbedding: null });
    expect(b.items.map((i) => i.jobId)).toEqual(a.items.map((i) => i.jobId));
  });
});
