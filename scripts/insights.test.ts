/**
 * Guard for the insights page arithmetic (JH-058).
 *
 * The server decides what the numbers are; `apps/web/src/lib/insights.ts`
 * only decides how they are shown. That module is React-free, so CI covers it
 * here — the web app has no test runner of its own.
 *
 * The cases worth guarding are the ones where a careless default would lie:
 * `null` means "nobody answered yet", which is not 0%, and a missing score is
 * not a zero score.
 */
import { describe, expect, it } from "bun:test";
import {
  barWidth,
  deltaText,
  percent,
  samplesShort,
  score,
  sinceValue,
  topBuckets,
  weightChanges,
} from "../apps/web/src/lib/insights.ts";

describe("percent", () => {
  it("writes a rate as a rounded percentage", () => {
    expect(percent(0.62)).toBe("62%")
    expect(percent(0.6251)).toBe("63%")
    expect(percent(0)).toBe("0%")
    expect(percent(1)).toBe("100%")
  });

  it("shows a dash when nothing has been answered", () => {
    expect(percent(null)).toBe("—")
    expect(percent(Number.NaN)).toBe("—")
  });
});

describe("barWidth", () => {
  it("turns a rate into a percentage of the bar", () => {
    expect(barWidth(0.5)).toBe(50)
    expect(barWidth(0)).toBe(0)
    expect(barWidth(1)).toBe(100)
  });

  it("keeps a bad value inside the bar", () => {
    expect(barWidth(-0.4)).toBe(0)
    expect(barWidth(2.5)).toBe(100)
    expect(barWidth(null)).toBe(0)
  });
});

describe("score", () => {
  it("keeps one decimal", () => {
    expect(score(78.44)).toBe("78.4")
    expect(score(100)).toBe("100.0")
  });

  it("does not turn a missing score into a zero", () => {
    expect(score(null)).toBe("—")
    expect(score(Number.NaN)).toBe("—")
  });
});

describe("topBuckets", () => {
  const buckets = [
    { key: "typescript", applications: 3 },
    { key: "python", applications: 9 },
    { key: "aws", applications: 3 },
  ];

  it("puts the biggest bucket first and breaks ties by key", () => {
    expect(topBuckets(buckets).map((bucket) => bucket.key)).toEqual(["python", "aws", "typescript"])
  });

  it("cuts the list to the limit", () => {
    expect(topBuckets(buckets, 2)).toHaveLength(2)
  });

  it("leaves the array it was given alone", () => {
    const before = buckets.map((bucket) => bucket.key)
    topBuckets(buckets)
    expect(buckets.map((bucket) => bucket.key)).toEqual(before)
  });
});

describe("sinceValue", () => {
  const now = new Date("2026-10-29T12:00:00.000Z")

  it("asks for nothing when the range is all time", () => {
    expect(sinceValue(null, now)).toBeUndefined()
  });

  it("counts the days back from now as a plain date", () => {
    expect(sinceValue(30, now)).toBe("2026-09-29")
    expect(sinceValue(1, now)).toBe("2026-10-28")
    expect(sinceValue(365, now)).toBe("2025-10-29")
  });
});

describe("weightChanges", () => {
  const current = { skill: 0.55, seniority: 0.2, location: 0.15, recency: 0.1 }

  it("proposes nothing while the samples are short", () => {
    expect(weightChanges(current, null)).toEqual([])
  });

  it("reports every dimension, with a rounded delta", () => {
    const changes = weightChanges(current, {
      skill: 0.6,
      seniority: 0.15,
      location: 0.15,
      recency: 0.1,
    })
    expect(changes.map((change) => change.key)).toEqual([
      "skill",
      "seniority",
      "location",
      "recency",
    ])
    expect(changes.map((change) => change.delta)).toEqual([0.05, -0.05, 0, 0])
  });

  it("does not leak floating point noise into the delta", () => {
    const [change] = weightChanges(current, {
      skill: 0.5,
      seniority: 0.2,
      location: 0.15,
      recency: 0.1,
    })
    expect(change?.delta).toBe(-0.05)
  });
});

describe("deltaText", () => {
  it("signs the change so a shrinking weight is visible", () => {
    expect(deltaText(0.05)).toBe("+0.05")
    expect(deltaText(-0.05)).toBe("-0.05")
  });

  it("leaves a zero change unsigned", () => {
    expect(deltaText(0)).toBe("0.00")
  });
});

describe("samplesShort", () => {
  it("counts the answered applications a proposal still needs", () => {
    expect(samplesShort({ samples: 3, minSamples: 10 })).toBe(7)
  });

  it("never asks for a negative number once the samples are enough", () => {
    expect(samplesShort({ samples: 12, minSamples: 10 })).toBe(0)
  });
});
