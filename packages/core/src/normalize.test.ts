/**
 * Tests for normalization and dedupe behavior (FR-JOB-3, tech spec §3).
 * Focus on the real risks: cross-board dedupe precision and hash idempotency.
 */
import { describe, expect, test } from "bun:test";
import {
  dedupeKey,
  descriptionHash,
  inferSeniority,
  mapCareerLevel,
  normalizeCompany,
  normalizeJob,
  normalizeLocation,
  normalizeTitle,
} from "./normalize.ts";

describe("normalizeCompany", () => {
  test("drops the 'logo' suffix from Bayt alt-text", () => {
    expect(normalizeCompany("Michael Page logo")).toBe("michael page");
  });

  test("treats names that differ in capitalization/punctuation as equal", () => {
    expect(normalizeCompany("Compass Technologies")).toBe(normalizeCompany("compass-technologies"));
  });
});

describe("normalizeTitle", () => {
  test("drops gender annotations and parenthesized qualifications", () => {
    expect(normalizeTitle("Sensor Integration Engineer (m/f/d)")).toBe("sensor integration engineer");
  });

  test("compresses separators", () => {
    expect(normalizeTitle("Software  Engineer — Backend")).toBe("software engineer backend");
  });
});

describe("normalizeLocation", () => {
  test("takes the first segment so 'Dubai, UAE' == 'Dubai'", () => {
    expect(normalizeLocation("Dubai, UAE")).toBe(normalizeLocation("Dubai"));
  });

  test("drops the 'Metropolitan Area' phrase from LinkedIn", () => {
    expect(normalizeLocation("Jakarta Metropolitan Area")).toBe("jakarta");
  });
});

describe("inferSeniority / mapCareerLevel", () => {
  test("detects the career level from the title", () => {
    expect(inferSeniority("Senior Backend Engineer")).toBe("senior");
    expect(inferSeniority("Software Engineer Intern")).toBe("junior");
    expect(inferSeniority("Staff Software Engineer")).toBe("principal");
    expect(inferSeniority("Engineering Manager")).toBe("lead");
    expect(inferSeniority("Backend Engineer")).toBeUndefined();
  });

  test("'lead' wins over 'senior' when both appear", () => {
    expect(inferSeniority("Senior Lead Engineer")).toBe("lead");
  });

  test("maps Bayt career-level labels", () => {
    expect(mapCareerLevel("Management")).toBe("lead");
    expect(mapCareerLevel("Senior level")).toBe("senior");
    expect(mapCareerLevel("Entry level")).toBe("junior");
    expect(mapCareerLevel("")).toBeUndefined();
  });
});

describe("descriptionHash", () => {
  test("stable across markup and whitespace differences", () => {
    const a = descriptionHash("<p>Build   things</p>\n\n<div>with  Redis</div>");
    const b = descriptionHash("Build things with Redis");
    expect(a).toBe(b);
  });

  test("changes when the content changes", () => {
    expect(descriptionHash("uses Redis")).not.toBe(descriptionHash("uses Postgres"));
  });

  test("is idempotent (NFR-6)", () => {
    const d = "some long description text";
    expect(descriptionHash(d)).toBe(descriptionHash(d));
  });
});

describe("dedupeKey (FR-JOB-3)", () => {
  test("the same posting from two boards produces the same key", () => {
    const gh = normalizeJob({
      source: "greenhouse", sourceJobId: "1", url: "https://a",
      title: "Senior Software Engineer (m/f/d)", company: "Acme Inc", location: "Dubai, UAE",
    });
    const bayt = normalizeJob({
      source: "bayt", sourceJobId: "2", url: "https://b",
      title: "senior software engineer", company: "ACME INC.", location: "Dubai",
    });
    expect(gh.dedupeKey).toBe(bayt.dedupeKey);
  });

  test("similar titles at different companies are NOT deduped (precision)", () => {
    const a = dedupeKey(normalizeCompany("Acme"), normalizeTitle("Backend Engineer"), "dubai");
    const b = dedupeKey(normalizeCompany("Globex"), normalizeTitle("Backend Engineer"), "dubai");
    expect(a).not.toBe(b);
  });

  test("the same posting in different cities is NOT deduped", () => {
    const dubai = normalizeJob({
      source: "x", sourceJobId: "1", url: "u", title: "Backend Engineer",
      company: "Acme", location: "Dubai, UAE",
    });
    const abuDhabi = normalizeJob({
      source: "x", sourceJobId: "2", url: "u", title: "Backend Engineer",
      company: "Acme", location: "Abu Dhabi, UAE",
    });
    expect(dubai.dedupeKey).not.toBe(abuDhabi.dedupeKey);
  });
});

describe("normalizeJob", () => {
  test("infers seniority from the title when the source does not provide it", () => {
    expect(normalizeJob({
      source: "s", sourceJobId: "1", url: "u", title: "Junior Data Analyst",
    }).seniority).toBe("junior");
  });

  test("source seniority is not overridden by title inference", () => {
    expect(normalizeJob({
      source: "bayt", sourceJobId: "1", url: "u",
      title: "Software Engineer", seniority: "lead",
    }).seniority).toBe("lead");
  });
});
