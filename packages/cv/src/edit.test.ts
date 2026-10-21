import { describe, expect, it } from "bun:test";
import type { MasterCv } from "@jh/core";
import { applyCvEdit, hasCvEdit } from "./edit";

const base: MasterCv = {
  contact: { name: "Budi", email: "budi@example.com", links: ["https://github.com/budi"] },
  summary: "Backend engineer",
  experience: [
    {
      company: "Acme",
      title: "Engineer",
      start: "2020",
      end: null,
      bullets: ["Built API"],
    },
  ],
  education: [{ institution: "Univ" }],
  skills: ["TypeScript", "Postgres"],
  projects: [],
  certifications: [],
  meta: { parsedAt: "2026-01-01T00:00:00.000Z", parserVersion: "1", sourceKind: "pdf" },
};

describe("applyCvEdit", () => {
  it("merges contact without dropping other fields", () => {
    const next = applyCvEdit(base, { contact: { name: "Budi Santoso" } });
    expect(next.contact).toEqual({ ...base.contact, name: "Budi Santoso" });
    expect(base.contact.name).toBe("Budi");
  });

  it("replaces skills, trims whitespace, and drops duplicates", () => {
    const next = applyCvEdit(base, { skills: [" Go ", "go", "Rust", ""] });
    expect(next.skills).toEqual(["Go", "Rust"]);
  });

  it("an empty summary removes the summary", () => {
    const next = applyCvEdit(base, { summary: "   " });
    expect(next.summary).toBeUndefined();
  });

  it("preserves fields that were not edited", () => {
    const next = applyCvEdit(base, { summary: "Senior backend engineer" });
    expect(next.experience).toEqual(base.experience);
    expect(next.education).toEqual(base.education);
    expect(next.meta).toEqual(base.meta);
  });
});

describe("hasCvEdit", () => {
  it("detects an empty patch", () => {
    expect(hasCvEdit({})).toBe(false);
    expect(hasCvEdit({ summary: undefined })).toBe(false);
  });

  it("detects a non-empty patch", () => {
    expect(hasCvEdit({ contact: { name: "Budi" } })).toBe(true);
    expect(hasCvEdit({ skills: [] })).toBe(true);
  });
});
