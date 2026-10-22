import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "@jh/db";
import app from "./routes";
import { closeSql, getSql } from "../infrastructure/db";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

dbDescribe("Matching insights API route", () => {
  let sql: Sql;

  beforeAll(async () => {
    sql = getSql();
  });

  afterAll(async () => {
    await closeSql();
  });

  it("returns the insights of the current user", async () => {
    const res = await app.request("/api/matching/insights");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        totals: { applications: number; callbackRate: number | null };
        bySkill: unknown[];
        weights: { current: Record<string, number>; applied: boolean };
        notes: string[];
      };
    };
    expect(typeof body.data.totals.applications).toBe("number");
    expect(Array.isArray(body.data.bySkill)).toBe(true);
    // The insights never change the scoring weights.
    expect(body.data.weights.applied).toBe(false);
    expect(body.data.weights.current).toEqual({
      skill: 0.55,
      seniority: 0.2,
      location: 0.15,
      recency: 0.1,
    });
  });

  it("rejects a broken date", async () => {
    const res = await app.request("/api/matching/insights?since=not-a-date");
    expect(res.status).toBe(400);
  });

  it("accepts a date and a sample threshold", async () => {
    const res = await app.request("/api/matching/insights?since=2020-01-01&minSamples=5");
    expect(res.status).toBe(200);
  });
});
