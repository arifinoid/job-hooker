/**
 * Guard for the tailored CV viewer arithmetic (JH-056).
 *
 * `apps/web/src/lib/variant.ts` has no React in it, so CI covers it here.
 * The cases worth guarding are the ones a viewer gets subtly wrong: a CV whose
 * bullets only moved still changed, and a blocking violation is not the same
 * thing as a warning.
 */
import { describe, expect, it } from "bun:test";
import {
  cvStats,
  diffCounts,
  hasDiff,
  period,
  splitViolations,
} from "../apps/web/src/lib/variant.ts";

describe("diffCounts", () => {
  it("counts both sides and their sum", () => {
    const counts = diffCounts({
      added: ["a", "b"],
      removed: ["c"],
      reordered: true,
    });
    expect(counts).toEqual({ added: 2, removed: 1, total: 3 });
  });

  it("reports zero for an empty diff", () => {
    expect(diffCounts({ added: [], removed: [], reordered: false })).toEqual({
      added: 0,
      removed: 0,
      total: 0,
    });
  });
});

describe("hasDiff", () => {
  it("is false when nothing was touched", () => {
    expect(hasDiff({ added: [], removed: [], reordered: false })).toBe(false);
  });

  it("is true when a bullet was added or removed", () => {
    expect(hasDiff({ added: ["a"], removed: [], reordered: false })).toBe(true);
    expect(hasDiff({ added: [], removed: ["b"], reordered: false })).toBe(true);
  });

  it("is true when the bullets only moved", () => {
    expect(hasDiff({ added: [], removed: [], reordered: true })).toBe(true);
  });
});

describe("splitViolations", () => {
  const blocking = { blocking: true, detail: "invented number" };
  const warning = { blocking: false, detail: "reads senior" };

  it("keeps the two kinds apart", () => {
    expect(splitViolations([warning, blocking])).toEqual({
      blocking: [blocking],
      warnings: [warning],
    });
  });

  it("handles either side being empty", () => {
    expect(splitViolations([])).toEqual({ blocking: [], warnings: [] });
    expect(splitViolations([blocking]).warnings).toEqual([]);
  });
});

describe("period", () => {
  it("leaves the open end open, so the caller can translate it", () => {
    expect(period({ start: "2020-01", end: null })).toEqual({ from: "2020-01", to: null });
    expect(period({ start: "2020-01" })).toEqual({ from: "2020-01", to: null });
    expect(period({ start: "2020-01", end: "" })).toEqual({ from: "2020-01", to: null });
  });

  it("trims both ends", () => {
    expect(period({ start: " 2020-01 ", end: " 2023-06 " })).toEqual({
      from: "2020-01",
      to: "2023-06",
    });
  });

  it("survives an entry with no dates at all", () => {
    expect(period({})).toEqual({ from: "", to: null });
  });
});

describe("cvStats", () => {
  it("counts roles, bullets, education and skills", () => {
    const stats = cvStats({
      experience: [{ bullets: ["a", "b"] }, { bullets: [] }, { bullets: ["c"] }],
      education: [{}, {}],
      skills: ["TypeScript"],
    });
    expect(stats).toEqual({ roles: 3, bullets: 3, education: 2, skills: 1 });
  });

  it("handles a CV with nothing in it", () => {
    expect(cvStats({ experience: [], education: [], skills: [] })).toEqual({
      roles: 0,
      bullets: 0,
      education: 0,
      skills: 0,
    });
  });
});
