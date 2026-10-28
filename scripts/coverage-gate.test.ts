/**
 * Guard for the coverage gate (JH-081).
 *
 * The gate is the only thing standing between a shrinking suite and a green
 * CI, so the parsing and the comparison are tested here: a gate that misreads
 * the report would pass everything.
 */
import { describe, expect, it } from "bun:test";
import {
  DEFAULTS,
  evaluate,
  parseLcov,
  percent,
  worstFiles,
  type Minimums,
} from "./coverage-gate.ts";

const REPORT = [
  "TN:",
  "SF:packages/core/src/index.ts",
  "FNF:2",
  "FNH:2",
  "LF:10",
  "LH:10",
  "end_of_record",
  "TN:",
  "SF:packages/db/src/repo.ts",
  "FNF:8",
  "FNH:2",
  "LF:30",
  "LH:6",
  "end_of_record",
].join("\n");

const MINIMUMS: Minimums = { lines: 50, functions: 40 };
const SHIPPED: Minimums = { lines: DEFAULTS.minLines, functions: DEFAULTS.minFunctions };

describe("parseLcov", () => {
  it("sums the totals across files", () => {
    const totals = parseLcov(REPORT);
    expect(totals.lines).toEqual({ hit: 16, found: 40 });
    expect(totals.functions).toEqual({ hit: 4, found: 10 });
  });

  it("keeps the per-file lines so the failure can name them", () => {
    const totals = parseLcov(REPORT);
    expect(totals.files).toEqual([
      { file: "packages/core/src/index.ts", lines: { hit: 10, found: 10 } },
      { file: "packages/db/src/repo.ts", lines: { hit: 6, found: 30 } },
    ]);
  });

  it("returns zeros for an empty report", () => {
    expect(parseLcov("").lines).toEqual({ hit: 0, found: 0 });
  });
});

describe("percent", () => {
  it("does not divide by zero", () => {
    expect(percent(0, 0)).toBe(0);
  });

  it("reports the share that ran", () => {
    expect(percent(16, 40)).toBe(40);
  });
});

describe("evaluate", () => {
  it("passes when every metric clears its minimum", () => {
    const rows = evaluate(parseLcov(REPORT), { lines: 30, functions: 30 });
    expect(rows.map((row) => row.value >= row.min)).toEqual([true, true]);
  });

  it("flags the metric that is under, and only that one", () => {
    const rows = evaluate(parseLcov(REPORT), MINIMUMS);
    const failed = rows.filter((row) => row.value < row.min).map((row) => row.name);
    expect(failed).toEqual(["lines"]);
  });

  it("fails a run that covered nothing", () => {
    const rows = evaluate(parseLcov(""), SHIPPED);
    expect(rows.every((row) => row.value < row.min)).toBe(true);
  });
});

describe("worstFiles", () => {
  it("puts the weakest file first", () => {
    expect(worstFiles(parseLcov(REPORT).files)[0]?.file).toBe("packages/db/src/repo.ts");
  });

  it("ignores files too small to say anything about", () => {
    expect(worstFiles(parseLcov(REPORT).files, 5, 20)).toHaveLength(1);
  });
});
