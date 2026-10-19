import { describe, expect, it } from "bun:test";
import { keywordRows } from "./enrich.ts";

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
