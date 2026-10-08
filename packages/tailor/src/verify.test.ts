import { describe, expect, test } from "bun:test";
import type { CvFact, MasterCv } from "@jh/core";
import { verifyTailoredCv } from "./verify.ts";

function cv(overrides: Partial<MasterCv> = {}): MasterCv {
  return {
    contact: { name: "Jane", links: [] },
    summary: "Backend engineer",
    experience: [
      { company: "Acme Corp", title: "Backend Engineer", bullets: ["Cut deploy time 65% with Kubernetes."] },
    ],
    education: [{ institution: "TU Berlin", degree: "MSc" }],
    skills: ["Kubernetes"],
    projects: [],
    certifications: [],
    meta: { parsedAt: new Date(0).toISOString(), parserVersion: "test", sourceKind: "pdf" },
    ...overrides,
  };
}

const FACTS: CvFact[] = [
  { id: "f1", masterCvId: "m", kind: "role", text: "Backend Engineer @ Acme Corp", entities: ["Acme Corp"], numbers: [], provenance: { section: "experience", index: 0 } },
  { id: "f2", masterCvId: "m", kind: "bullet", text: "Cut deploy time 65% with Kubernetes.", entities: ["Kubernetes"], numbers: ["65%"], provenance: { section: "experience[0].bullets", index: 0 } },
  { id: "f3", masterCvId: "m", kind: "edu", text: "MSc, TU Berlin", entities: ["TU Berlin"], numbers: [], provenance: { section: "education", index: 0 } },
];

describe("verifier anti-fabrikasi", () => {
  test("menerima parafrase yang mempertahankan angka", () => {
    const tailored = cv({
      experience: [{ company: "Acme Corp", title: "Backend Engineer", bullets: ["Reduced deploy time by 65% using Kubernetes orchestration."] }],
    });
    const outcome = verifyTailoredCv(tailored, FACTS);
    expect(outcome.violations).toHaveLength(0);
    expect(outcome.blocked).toBe(false);
  });

  test("MEMBLOKIR angka karangan — kasus paling berbahaya", () => {
    const tailored = cv({
      experience: [{ company: "Acme Corp", title: "Backend Engineer", bullets: ["Cut deploy time 95% and saved $2M annually."] }],
    });
    const outcome = verifyTailoredCv(tailored, FACTS);
    expect(outcome.blocked).toBe(true);
    expect(outcome.violations.map((v) => v.kind)).toContain("unknown_number");
    expect(outcome.violations.every((v) => v.blocking)).toBe(true);
  });

  test("MEMBLOKIR entitas organisasi yang tidak ada di sumber", () => {
    const tailored = cv({
      experience: [
        { company: "Google Inc", title: "Backend Engineer", bullets: ["Worked at Google Inc on search."] },
      ],
    });
    const outcome = verifyTailoredCv(tailored, FACTS);
    expect(outcome.blocked).toBe(true);
    expect(outcome.violations.map((v) => v.kind)).toContain("unknown_entity");
  });

  test("MEMBLOKIR inflasi senioritas saat judul naik", () => {
    const tailored = cv({
      experience: [{ company: "Acme Corp", title: "Senior Backend Engineer", bullets: [] }],
    });
    const outcome = verifyTailoredCv(tailored, FACTS);
    expect(outcome.blocked).toBe(true);
    expect(outcome.violations.map((v) => v.kind)).toContain("seniority_inflation");
  });

  test("tidak memblokir bila senioritas tetap atau turun", () => {
    const tailored = cv({
      experience: [{ company: "Acme Corp", title: "Backend Engineer II", bullets: [] }],
    });
    expect(verifyTailoredCv(tailored, FACTS).blocked).toBe(false);
  });

  test("allowlist membiarkan entitas yang disetujui", () => {
    const tailored = cv({ skills: ["Google Cloud Platform Inc"] });
    expect(verifyTailoredCv(tailored, FACTS).blocked).toBe(true);
    expect(verifyTailoredCv(tailored, FACTS, { allowlist: ["Google Cloud Platform Inc"] }).blocked).toBe(false);
  });

  test("angka telanjang satu digit tidak memblokir (versi teknologi)", () => {
    const tailored = cv({ skills: ["Kubernetes 1"] });
    const outcome = verifyTailoredCv(tailored, FACTS);
    expect(outcome.blocked).toBe(false);
  });
});
