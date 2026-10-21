import { describe, expect, it } from "bun:test";
import type { Keyword, MasterCv } from "@jh/core";
import { inferSeniority, scoreMatch } from "./score.ts";

const now = new Date("2026-10-21T00:00:00Z");

const master: MasterCv = {
  contact: { name: "Test User", location: "Jakarta, Indonesia", links: [] },
  summary: "Senior backend engineer",
  experience: [
    {
      company: "Example",
      title: "Senior Backend Engineer",
      location: "Jakarta, Indonesia",
      bullets: ["Built TypeScript APIs with PostgreSQL and AWS"],
      start: "2022-01",
      end: null,
    },
  ],
  education: [],
  skills: ["TypeScript", "PostgreSQL", "AWS"],
  projects: [],
  certifications: [],
  meta: { parsedAt: now.toISOString(), parserVersion: "test", sourceKind: "json_resume" },
};

const keywords: Keyword[] = [
  { term: "TypeScript", termNorm: "typescript", weight: 3, kind: "must" },
  { term: "PostgreSQL", termNorm: "postgresql", weight: 2, kind: "must" },
  { term: "AWS", termNorm: "aws", weight: 2, kind: "must" },
];

const job = {
  id: "job-1",
  title: "Senior Backend Engineer",
  seniority: "senior",
  remote: true,
  location: "Remote",
  postedAt: new Date("2026-10-19T00:00:00Z"),
};

describe("scoreMatch", () => {
  it("menghasilkan skor 0-100 dengan semua subscores", () => {
    const result = scoreMatch({ masterCv: master, job, keywords, now });

    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBeLessThanOrEqual(100);
    expect(result.subscores.skill).toBe(1);
    expect(result.subscores.seniority).toBe(1);
    expect(result.subscores.location).toBe(1);
    expect(result.subscores.recency).toBe(1);
    expect(result.score).toBe(100);
    expect(result.model).toBe("deterministic-v1");
  });

  it("menurunkan skill score dan menulis gap saat keyword tidak ada bukti", () => {
    const result = scoreMatch({
      masterCv: master,
      job,
      keywords: [...keywords, { term: "Rust", termNorm: "rust", weight: 3, kind: "must" }],
      now,
    });

    expect(result.subscores.skill).toBeLessThan(1);
    expect(result.reasons[0]).toContain("Kekurangan: Rust");
  });

  it("menghukum selisih seniority secara deterministik", () => {
    const result = scoreMatch({
      masterCv: master,
      job: { ...job, title: "Backend Engineer", seniority: "mid" },
      keywords,
      now,
    });

    expect(result.subscores.seniority).toBe(0.75);
    expect(result.reasons[1]).toContain("selisih 1 level");
  });

  it("memberi skor netral saat seniority/lokasi tidak tersedia", () => {
    const result = scoreMatch({
      masterCv: { ...master, experience: [], contact: { ...master.contact, location: undefined } },
      job: { ...job, title: "Backend Engineer", seniority: null, remote: null, location: null },
      keywords,
      now,
    });

    expect(result.subscores.seniority).toBe(0.6);
    expect(result.subscores.location).toBe(0.5);
  });

  it("menghukum lokasi berbeda dan lowongan lama", () => {
    const result = scoreMatch({
      masterCv: master,
      job: {
        ...job,
        remote: false,
        location: "Berlin, Germany",
        postedAt: new Date("2026-01-01T00:00:00Z"),
      },
      keywords,
      now,
    });

    expect(result.subscores.location).toBe(0.2);
    expect(result.subscores.recency).toBe(0.2);
  });

  it("mendeteksi level seniority dari judul", () => {
    expect(inferSeniority("Senior Backend Engineer")).toBe("senior");
    expect(inferSeniority("Engineering Manager")).toBe("lead");
    expect(inferSeniority("Junior Developer")).toBe("junior");
    expect(inferSeniority("Software Engineer")).toBeNull();
  });
});
