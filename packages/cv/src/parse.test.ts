import { describe, expect, test } from "bun:test";
import { extractDocument } from "./extract.ts";
import { extractFacts, parseCv } from "./parse.ts";
import { buildCoverageReport, extractKeywords, lintCv, sanitizeDescription } from "./keywords.ts";
import type { CoverageBucket, CoverageReport, Keyword, MasterCv } from "@jh/core";

const PARSER_PROBE = "test";

const FIXTURE = "packages/cv/fixtures/sample-cv.pdf";

function emptyCv(summary?: string): MasterCv {
  return {
    contact: { name: "A", links: [] },
    summary,
    experience: [], education: [], skills: [], projects: [], certifications: [],
    meta: { parsedAt: new Date(0).toISOString(), parserVersion: PARSER_PROBE, sourceKind: "pdf" },
  };
}

function bucket(report: CoverageReport, kws: Keyword[], term: string): CoverageBucket {
  const kw = kws.find((k) => k.termNorm === term);
  if (!kw) throw new Error(`keyword ${term} is not in the extraction result`);
  const item = report.items.find((i) => i.term === kw.term);
  if (!item) throw new Error(`keyword ${term} is not in the gap report`);
  return item.bucket;
}

async function sampleCv() {
  const bytes = new Uint8Array(await Bun.file(FIXTURE).arrayBuffer());
  const doc = await extractDocument(bytes, "sample-cv.pdf");
  return { doc, result: parseCv(doc.text, doc.kind) };
}

describe("PDF extraction", () => {
  test("preserves line boundaries instead of flattening into one line", async () => {
    const { doc } = await sampleCv();
    const lines = doc.text.split("\n").filter((l) => l.trim());
    // Real bug: { mergePages: true } makes this 1 line and loses the sections.
    expect(lines.length).toBeGreaterThan(10);
    expect(lines[0]!.trim()).toBe("Jane Doe");
    expect(lines).toContain("SUMMARY");
  });

  test("rejects an unknown format with a message naming the supported formats", async () => {
    await expect(extractDocument(new Uint8Array([1, 2, 3]), "cv.rtf")).rejects.toThrow(
      /Unsupported format/,
    );
  });
});

describe("CV parser", () => {
  test("separates contact, experience, education, and skills", async () => {
    const { result } = await sampleCv();
    expect(result.parseable).toBe(true);
    expect(result.masterCv.contact.name).toBe("Jane Doe");
    expect(result.masterCv.contact.email).toBe("jane.doe@example.com");
    expect(result.masterCv.contact.phone).toContain("+971");
    expect(result.masterCv.experience).toHaveLength(2);
    expect(result.masterCv.education[0]!.institution).toBe("TU Berlin");
    expect(result.masterCv.skills).toContain("Kubernetes");
  });

  test("converts date ranges to ISO months; 'Present' becomes null", async () => {
    const { result } = await sampleCv();
    const [acme, globex] = result.masterCv.experience;
    expect(acme!.start).toBe("2021-01");
    expect(acme!.end).toBeNull();
    expect(globex!.start).toBe("2018-01");
    expect(globex!.end).toBe("2021-01");
  });

  test("attaches bullets to their owning experience instead of piling them up", async () => {
    const { result } = await sampleCv();
    const [acme, globex] = result.masterCv.experience;
    expect(acme!.bullets).toHaveLength(2);
    expect(globex!.bullets).toHaveLength(1);
    expect(acme!.bullets[0]).toContain("Kubernetes");
  });

  test("merges a wrapped bullet back into one bullet", () => {
    const text = `Rohmad Arifin
rohmad@example.com

SUMMARY
Seasoned software engineer.

EXPERIENCE
AIA Indonesia, Senior Software Engineer October 2024 – March 2026 | Jakarta, Indonesia
• Led the development and maintenance of legacy B2B dashboards built with Java Spring Boot, React.js,
and PostgreSQL, maintaining a 99.99% SLA for clients.
• Designed and implemented proactive system monitoring and logging strategies to detect, diagnose, and
resolve issues before they impacted end-users.

EDUCATION
Universitas Indonesia, S.Kom 2016 – 2020
`;
    const result = parseCv(text, "pdf");
    const [exp] = result.masterCv.experience;
    expect(exp!.bullets).toHaveLength(2);
    expect(exp!.bullets[0]).toBe(
      "Led the development and maintenance of legacy B2B dashboards built with Java Spring Boot, React.js, and PostgreSQL, maintaining a 99.99% SLA for clients.",
    );
    expect(exp!.bullets[1]).toBe(
      "Designed and implemented proactive system monitoring and logging strategies to detect, diagnose, and resolve issues before they impacted end-users.",
    );
  });

  test("keeps separate sentences apart instead of merging them", () => {
    const text = `Rohmad Arifin
rohmad@example.com

EXPERIENCE
AIA Indonesia, Senior Software Engineer October 2024 – March 2026 | Jakarta, Indonesia
• First bullet ends here.
Second line is a full sentence on its own.
`;
    const result = parseCv(text, "pdf");
    const [exp] = result.masterCv.experience;
    expect(exp!.bullets).toHaveLength(2);
    expect(exp!.bullets[1]).toBe("Second line is a full sentence on its own.");
  });

  test("multi-line PDF layout: all experience & education detected", () => {
    const text = `Rohmad Arifin
+6281318414457
rohmad @example.com

SUMMARY
Seasoned software engineer.

EXPERIENCE
Alto Network, Fullstack Associate Manager March 2026 – Present | Jakarta, Indonesia
Led a team of 11 software engineers.
AIA Indonesia, Senior Software Engineer October 2024 – March 2026 | Jakarta, Indonesia
Resolved critical bugs.
eFishery
Software Engineer - Platform
September 2021 – August 2024
Bandung, Indonesia (Remote)
Managed developer tools.
Jubelio , Full-stack Engineer June 2020 – September 2021
Jakarta, Indonesia (Hybrid)
Wrote integration code.
Sicepat Express Indonesia
React Native Developer
December 2019 – June 2020
Jakarta, Indonesia (On-site)
Developed mobile applications.
Impact Byte
Asst. Tech Mentor & Software Engineer - Frontend
May 2019 – November 2019
Jakarta, Indonesia (On-site)
Developed a learning web app.

EDUCATION
Universitas Brawijaya
Malang, Indonesia | September 2011 – April 2016
`;

    const result = parseCv(text, "pdf");
    expect(result.parseable).toBe(true);
    expect(result.masterCv.contact.email).toBe("rohmad@example.com");
    expect(result.masterCv.experience).toHaveLength(6);

    const [alto, aia, efishery, jubelio, sicepat, impact] = result.masterCv.experience;
    expect(alto!.company).toBe("Alto Network");
    expect(alto!.title).toBe("Fullstack Associate Manager");
    expect(alto!.location).toBe("Jakarta, Indonesia");
    expect(alto!.start).toBe("2026-03");
    expect(alto!.end).toBeNull();

    expect(aia!.company).toBe("AIA Indonesia");
    expect(aia!.title).toBe("Senior Software Engineer");
    expect(aia!.start).toBe("2024-10");
    expect(aia!.end).toBe("2026-03");

    expect(efishery!.company).toBe("eFishery");
    expect(efishery!.title).toBe("Software Engineer - Platform");
    expect(efishery!.location).toBe("Bandung, Indonesia (Remote)");
    expect(efishery!.start).toBe("2021-09");
    expect(efishery!.end).toBe("2024-08");

    expect(jubelio!.company).toBe("Jubelio");
    expect(jubelio!.title).toBe("Full-stack Engineer");
    expect(jubelio!.location).toBe("Jakarta, Indonesia (Hybrid)");
    expect(sicepat!.company).toBe("Sicepat Express Indonesia");
    expect(sicepat!.title).toBe("React Native Developer");
    expect(impact!.company).toBe("Impact Byte");

    expect(result.masterCv.education).toHaveLength(1);
    expect(result.masterCv.education[0]!.institution).toBe("Universitas Brawijaya");
    expect(result.masterCv.education[0]!.start).toBe("2011-09");
    expect(result.masterCv.education[0]!.end).toBe("2016-04");

    const bullets = result.masterCv.experience.flatMap((e) => e.bullets);
    expect(bullets.every((b) => b.trim().length > 0)).toBe(true);
    expect(bullets).toContain("Managed developer tools.");
  });

  test("blank lines between PDF extraction results do not break multi-line headers", () => {
    const text = `Rohmad Arifin
rohmadarifin007 @gmail.com

EXPERIENCE
Alto Network, Fullstack Associate Manager March 2026 – Present | Jakarta, Indonesia

Led a team.

eFishery

Software Engineer - Platform

September 2021 – August 2024

Bandung, Indonesia (Remote)

Built tools.

EDUCATION
University of Brawijaya , Bachelor of Applied

Science - BASc. Fisheries Sciences and Technologies

September 2011 – April 2016 | Malang, Indonesia
`;

    const result = parseCv(text, "pdf");
    expect(result.masterCv.contact.email).toBe("rohmadarifin007@gmail.com");
    expect(result.masterCv.experience).toHaveLength(2);
    expect(result.masterCv.experience[1]!.company).toBe("eFishery");
    expect(result.masterCv.experience[1]!.title).toBe("Software Engineer - Platform");
    expect(result.masterCv.experience[1]!.location).toBe("Bandung, Indonesia (Remote)");
    expect(result.masterCv.education[0]!.institution).toBe("University of Brawijaya");
    expect(result.masterCv.education[0]!.degree).toBe("Bachelor");
    expect(result.masterCv.education[0]!.field).toContain("Applied Science");
  });

  test("education with the date above the institution name is still read", () => {
    const text = `Budi
budi@example.com

EXPERIENCE
Acme, Backend Engineer January 2020 – Present | Jakarta, Indonesia
Built APIs.

EDUCATION
September 2011 – April 2016 | Malang, Indonesia
Universitas Brawijaya
`;
    const result = parseCv(text, "pdf");
    expect(result.masterCv.education).toHaveLength(1);
    expect(result.masterCv.education[0]!.institution).toBe("Universitas Brawijaya");
    expect(result.masterCv.education[0]!.start).toBe("2011-09");
    expect(result.masterCv.education[0]!.end).toBe("2016-04");
  });

  test("parseable=false for an unreadable document — refusing is better than guessing", () => {
    const result = parseCv("gambar hasil scan tanpa teks", "pdf");
    expect(result.parseable).toBe(false);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.masterCv.experience).toHaveLength(0);
  });

  test("JSON Resume is used as-is without guessing", () => {
    const json = JSON.stringify({
      basics: { name: "Budi", email: "b@x.id", profiles: [{ url: "https://github.com/budi" }] },
      work: [{ name: "Tokopedia", position: "SWE", startDate: "2020-02", highlights: ["Skala 1M rpm"] }],
      skills: [{ name: "Go", keywords: ["Go", "gRPC"] }],
    });
    const result = parseCv(json, "json_resume");
    expect(result.parseable).toBe(true);
    expect(result.masterCv.contact.name).toBe("Budi");
    expect(result.masterCv.experience[0]!.company).toBe("Tokopedia");
    expect(result.masterCv.skills).toEqual(["Go", "gRPC"]);
  });

  test("broken JSON → not parseable, no throw", () => {
    const result = parseCv("{bukan json", "json_resume");
    expect(result.parseable).toBe(false);
  });
});

describe("atomic facts", () => {
  test("each bullet becomes one fact with numbers & entities extracted", async () => {
    const { result } = await sampleCv();
    const facts = extractFacts(result.masterCv, "pdf");
    const bullets = facts.filter((f) => f.kind === "bullet" && f.text.includes("Kubernetes"));
    expect(bullets).toHaveLength(1);
    expect(bullets[0]!.numbers).toContain("40");
    expect(bullets[0]!.numbers.some((n) => n.includes("65"))).toBe(true);
    expect(bullets[0]!.provenance.section).toContain("experience");
  });
});

describe("keyword engine", () => {
  test("drops leftover markup so it does not become a false keyword", () => {
    const dirty = '<div data-aria-level="2" class="x">We need <b>Kubernetes</b> and <b>Kubernetes</b> and <b>Kubernetes</b></div>';
    const kws = extractKeywords(dirty, { title: "Platform Engineer" });
    const terms = kws.map((k) => k.termNorm);
    expect(terms).toContain("kubernetes");
    expect(terms.some((t) => t.includes("aria") || t.includes("=") || t.startsWith("data-"))).toBe(false);
  });

  test("a word in the job title lands in the must bucket even when it appears once", () => {
    const kws = extractKeywords("Kami mencari orang untuk mengurus platform.", { title: "Platform Engineer" });
    const platform = kws.find((k) => k.termNorm === "platform");
    expect(platform?.kind).toBe("must");
    expect(platform?.weight).toBe(3);
  });

  test("filters stopwords", () => {
    const kws = extractKeywords("the and for with you our dan yang untuk", {});
    expect(kws).toHaveLength(0);
  });

  test("sanitizeDescription cleans attributes", () => {
    expect(sanitizeDescription('<a href="x" data-y="1">Halo</a>')).toBe("Halo");
  });
});

describe("gap report", () => {
  test("literal always wins over the root word; a root word becomes 'weak'", () => {
    const cv = emptyCv("Caching layer");
    const kws = extractKeywords("kubernetes caching", {});
    const report = buildCoverageReport(cv, kws);
    expect(bucket(report, kws, "caching")).toBe("covered");
    expect(bucket(report, kws, "kubernetes")).toBe("missing");
  });

  test("score is 0 when everything is 'missing', and no error on an empty keyword list", () => {
    const empty = emptyCv();
    const report = buildCoverageReport(empty, extractKeywords("kubernetes", {}));
    expect(report.score).toBe(0);
    expect(report.mustHaveScore).toBe(0);
    expect(buildCoverageReport(empty, []).score).toBe(0);
  });
});

describe("parseability linter", () => {
  test("flags an error when email/name is missing", async () => {
    const { result } = await sampleCv();
    const broken = { ...result.masterCv, contact: { name: "", links: [] } };
    const findings = lintCv(broken, "teks biasa");
    expect(findings.map((f) => f.code)).toContain("NO_NAME");
    expect(findings.map((f) => f.code)).toContain("NO_EMAIL");
  });

  test("the sample CV passes with no errors", async () => {
    const { result, doc } = await sampleCv();
    const errors = lintCv(result.masterCv, doc.text).filter((f) => f.severity === "error");
    expect(errors).toHaveLength(0);
  });
});
