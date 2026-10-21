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

describe("anti-fabrication verifier", () => {
  test("does not invent an organisation out of a degree field and an institution", () => {
    const tailored = cv({
      education: [
        {
          institution: "University of Brawijaya",
          degree: "Bachelor",
          field: "of Applied Science - BASc. Fisheries Sciences and Technologies",
        },
      ],
    });
    const facts: CvFact[] = [
      ...FACTS,
      {
        id: "f9",
        masterCvId: "m",
        kind: "edu",
        text: "Bachelor of Applied Science - BASc. Fisheries Sciences and Technologies, University of Brawijaya",
        entities: ["University of Brawijaya"],
        numbers: [],
        provenance: { section: "education", index: 0 },
      },
    ];

    const outcome = verifyTailoredCv(tailored, facts);
    expect(outcome.violations.filter((v) => v.kind === "unknown_entity")).toEqual([]);
    expect(outcome.blocked).toBe(false);
  });

  test("still blocks a genuinely invented organisation", () => {
    const tailored = cv({
      experience: [
        { company: "Acme Corp", title: "Backend Engineer", bullets: ["Worked at Globex University on payments."] },
      ],
    });
    const outcome = verifyTailoredCv(tailored, FACTS);
    const entityViolation = outcome.violations.find((v) => v.kind === "unknown_entity");
    expect(entityViolation).toBeDefined();
    expect(outcome.blocked).toBe(true);
  });

  test("accepts paraphrases that preserve the numbers", () => {
    const tailored = cv({
      experience: [{ company: "Acme Corp", title: "Backend Engineer", bullets: ["Reduced deploy time by 65% using Kubernetes orchestration."] }],
    });
    const outcome = verifyTailoredCv(tailored, FACTS);
    expect(outcome.violations).toHaveLength(0);
    expect(outcome.blocked).toBe(false);
  });

  test("BLOCKS fabricated numbers — the most dangerous case", () => {
    const tailored = cv({
      experience: [{ company: "Acme Corp", title: "Backend Engineer", bullets: ["Cut deploy time 95% and saved $2M annually."] }],
    });
    const outcome = verifyTailoredCv(tailored, FACTS);
    expect(outcome.blocked).toBe(true);
    expect(outcome.violations.map((v) => v.kind)).toContain("unknown_number");
    expect(outcome.violations.every((v) => v.blocking)).toBe(true);
  });

  test("BLOCKS organization entities that are absent from the source", () => {
    const tailored = cv({
      experience: [
        { company: "Google Inc", title: "Backend Engineer", bullets: ["Worked at Google Inc on search."] },
      ],
    });
    const outcome = verifyTailoredCv(tailored, FACTS);
    expect(outcome.blocked).toBe(true);
    expect(outcome.violations.map((v) => v.kind)).toContain("unknown_entity");
  });

  test("BLOCKS seniority inflation when the title is escalated", () => {
    const tailored = cv({
      experience: [{ company: "Acme Corp", title: "Senior Backend Engineer", bullets: [] }],
    });
    const outcome = verifyTailoredCv(tailored, FACTS);
    expect(outcome.blocked).toBe(true);
    expect(outcome.violations.map((v) => v.kind)).toContain("seniority_inflation");
  });

  test("does not block when seniority stays the same or is lowered", () => {
    const tailored = cv({
      experience: [{ company: "Acme Corp", title: "Backend Engineer II", bullets: [] }],
    });
    expect(verifyTailoredCv(tailored, FACTS).blocked).toBe(false);
  });

  test("allowlist lets approved entities through", () => {
    const tailored = cv({ skills: ["Google Cloud Platform Inc"] });
    expect(verifyTailoredCv(tailored, FACTS).blocked).toBe(true);
    expect(verifyTailoredCv(tailored, FACTS, { allowlist: ["Google Cloud Platform Inc"] }).blocked).toBe(false);
  });

  test("a bare single-digit number does not block (technology version)", () => {
    const tailored = cv({ skills: ["Kubernetes 1"] });
    const outcome = verifyTailoredCv(tailored, FACTS);
    expect(outcome.blocked).toBe(false);
  });
});
