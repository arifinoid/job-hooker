import { describe, it, expect } from "bun:test";
import { renderTxt } from "./renderer-txt.ts";
import { renderDocx, renderDocxAndLint } from "./renderer-docx.ts";
import { renderPdf, renderPdfAndLint } from "./renderer-pdf.ts";
import { lintCv } from "./linter.ts";

const sampleCv = {
  contact: {
    name: "John Doe",
    email: "john@example.com",
    phone: "+1234567890",
    location: "San Francisco, CA",
    links: ["https://github.com/johndoe", "https://linkedin.com/in/johndoe"],
  },
  summary: "Senior software engineer with 10+ years experience.",
  experience: [
    {
      company: "Acme Corp",
      title: "Senior Software Engineer",
      location: "San Francisco, CA",
      start: "2020-01",
      end: "Present",
      bullets: [
        "Led team of 5 engineers building scalable APIs",
        "Reduced latency 40% with Redis caching",
        "Migrated monolith to microservices on Kubernetes",
      ],
    },
    {
      company: "StartupXYZ",
      title: "Software Engineer",
      location: "Remote",
      start: "2017-03",
      end: "2019-12",
      bullets: [
        "Built real-time dashboard with React and WebSockets",
        "Implemented CI/CD pipeline reducing deploy time 60%",
      ],
    },
  ],
  education: [
    {
      institution: "Stanford University",
      degree: "M.S. Computer Science",
      field: "Distributed Systems",
      start: "2015-09",
      end: "2017-06",
    },
  ],
  skills: ["TypeScript", "React", "Node.js", "PostgreSQL", "Redis", "Kubernetes", "AWS"],
  projects: [
    {
      name: "OpenSource Tool",
      description: "CLI tool for database migration",
      links: ["https://github.com/johndoe/tool"],
    },
  ],
  certifications: [
    { name: "AWS Solutions Architect", issuer: "Amazon", date: "2021-03" },
  ],
  meta: { parsedAt: new Date().toISOString(), parserVersion: "1.0", sourceKind: "json_resume" as const },
};

describe("Renderer TXT", () => {
  it("renders basic CV to plain text", () => {
    const txt = renderTxt(sampleCv);
    expect(txt).toContain("John Doe");
    expect(txt).toContain("Acme Corp");
    expect(txt).toContain("Senior Software Engineer");
    expect(txt).toContain("TypeScript");
    expect(txt).toContain("Stanford University");
  });
});

describe("Renderer DOCX", () => {
  it("renders CV to DOCX buffer", async () => {
    const docx = await renderDocx(sampleCv);
    expect(docx).toBeInstanceOf(Uint8Array);
    expect(docx.length).toBeGreaterThan(1000);
  });

  it("renders DOCX and lints (round-trip check)", async () => {
    const { docx, violations } = await renderDocxAndLint(sampleCv);
    expect(docx).toBeInstanceOf(Uint8Array);
    expect(Array.isArray(violations)).toBe(true);
  });
});

describe("Renderer PDF", () => {
  it("renders CV to PDF buffer", async () => {
    const pdf = await renderPdf(sampleCv);
    expect(pdf).toBeInstanceOf(Uint8Array);
    expect(pdf.length).toBeGreaterThan(1000);
    // PDF magic bytes
    expect(pdf[0]).toBe(0x25); // %
    expect(pdf[1]).toBe(0x50); // P
    expect(pdf[2]).toBe(0x44); // D
    expect(pdf[3]).toBe(0x46); // F
  });

  it("renders PDF and lints (round-trip check)", async () => {
    const { pdf, violations } = await renderPdfAndLint(sampleCv);
    expect(pdf).toBeInstanceOf(Uint8Array);
    expect(Array.isArray(violations)).toBe(true);
  });
});

describe("Linter", () => {
  it("sanitizes text and returns violations array", () => {
    const violations: string[] = [];
    const result = lintCv("Hello [world] (test)", violations);
    expect(result).toContain("Hello");
    expect(violations).toEqual([]); // no violations for clean text
  });

  it("flags empty text", () => {
    const violations: string[] = [];
    lintCv("", violations);
    expect(violations).toContain("Empty after sanitization");
  });
});