import { describe, expect, test } from "bun:test";
import type { CvFact, MasterCv } from "@jh/core";
import { extractKeywords } from "@jh/cv";
import { rebuildCv, selectFacts, tailorCv } from "./index.ts";

const CV: MasterCv = {
  contact: { name: "Jane", links: [] },
  summary: "Backend engineer",
  experience: [
    { company: "Acme Corp", title: "Backend Engineer", bullets: [
      "Cut deploy time 65% with Kubernetes.",
      "Wrote internal wiki pages.",
      "Built event pipeline on Kafka handling 2M events per day.",
    ] },
  ],
  education: [], skills: ["Kubernetes", "Kafka"], projects: [], certifications: [],
  meta: { parsedAt: new Date(0).toISOString(), parserVersion: "t", sourceKind: "pdf" },
};

const FACTS: CvFact[] = [
  { id: "f1", masterCvId: "m", kind: "role", text: "Backend Engineer @ Acme Corp", entities: ["Acme Corp"], numbers: [], provenance: { section: "experience", index: 0 } },
  { id: "f2", masterCvId: "m", kind: "bullet", text: "Cut deploy time 65% with Kubernetes.", entities: ["Kubernetes"], numbers: ["65%"], provenance: { section: "experience[0].bullets", index: 0 } },
  { id: "f3", masterCvId: "m", kind: "bullet", text: "Wrote internal wiki pages.", entities: [], numbers: [], provenance: { section: "experience[0].bullets", index: 1 } },
  { id: "f4", masterCvId: "m", kind: "bullet", text: "Built event pipeline on Kafka handling 2M events per day.", entities: ["Kafka"], numbers: ["2M"], provenance: { section: "experience[0].bullets", index: 2 } },
];

const KWS = extractKeywords("We need Kubernetes and Kafka for our streaming platform.", {});
const COVERAGE = { score: 1, mustHaveScore: 1, items: KWS.map((k) => ({ term: k.term, bucket: "covered" as const, weight: k.weight })) };

describe("deterministic selector", () => {
  test("sorts relevant bullets first and irrelevant ones last", () => {
    const sel = selectFacts(FACTS, KWS, { maxBulletsPerRole: 3 });
    const bullets = sel.facts.filter((f) => f.kind === "bullet").map((f) => f.id);
    expect(bullets.indexOf("f3")).toBe(bullets.length - 1);
    expect(bullets.slice(0, 2)).toContain("f2");
  });

  test("limits the number of bullets per role", () => {
    const sel = selectFacts(FACTS, KWS, { maxBulletsPerRole: 2 });
    const bullets = sel.facts.filter((f) => f.provenance.section === "experience[0].bullets");
    expect(bullets).toHaveLength(2);
  });

  test("rebuildCv preserves the original text exactly and fills factMap", () => {
    const sel = selectFacts(FACTS, KWS, {});
    const { data, factMap } = rebuildCv(CV, sel);
    expect(data.experience[0]!.bullets.every((b) => CV.experience[0]!.bullets.includes(b))).toBe(true);
    expect(Object.keys(factMap).length).toBeGreaterThan(0);
  });
});

describe("tailorCv", () => {
  test("without an API key it still produces a CV (fallback) instead of failing", async () => {
    const out = await tailorCv(CV, FACTS, KWS, COVERAGE, { deterministicOnly: true });
    expect(out.fallbackApplied).toBe(true);
    expect(out.data.experience[0]!.bullets.length).toBeGreaterThan(0);
    expect(out.data.contact.name).toBe("Jane");
  });

  test("an LLM that invents numbers → the result is DISCARDED ENTIRELY, the original CV is used", async () => {
    const fake = async () =>
      new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ bullets: { "experience[0].bullets": ["Tripled revenue by 300% with Kubernetes."] } }) } }],
      }), { status: 200, headers: { "content-type": "application/json" } });

    const out = await tailorCv(CV, FACTS, KWS, COVERAGE, {
      deps: { fetchImpl: fake, config: { apiKey: "test", baseUrl: "http://x", model: "m", timeoutMs: 1000 } },
    });
    expect(out.llmUsed).toBe(true);
    expect(out.fallbackApplied).toBe(true);
    expect(out.fallbackReason).toBe("verifier_blocked");
    expect(out.violations.some((v) => v.blocking)).toBe(true);
    // No partial application: the fabricated text must not appear.
    expect(out.data.experience[0]!.bullets.join(" ")).not.toContain("300%");
  });

  test("an LLM that complies → the result is used and verified", async () => {
    const fake = async () =>
      new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ bullets: { "experience[0].bullets": ["Reduced deploy time by 65% using Kubernetes orchestration."] } }) } }],
      }), { status: 200, headers: { "content-type": "application/json" } });

    const out = await tailorCv(CV, FACTS, KWS, COVERAGE, {
      deps: { fetchImpl: fake, config: { apiKey: "test", baseUrl: "http://x", model: "m", timeoutMs: 1000 } },
    });
    expect(out.llmUsed).toBe(true);
    expect(out.fallbackApplied).toBe(false);
    expect(out.data.experience[0]!.bullets[0]).toContain("65%");
    expect(out.diffSummary.added.length).toBe(1);
  });

  test("a broken LLM response → fallback, no throw", async () => {
    const fake = async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: "sorry, I can't" } }] }), { status: 200 });
    const out = await tailorCv(CV, FACTS, KWS, COVERAGE, {
      deps: { fetchImpl: fake, config: { apiKey: "test", baseUrl: "http://x", model: "m", timeoutMs: 1000 } },
    });
    expect(out.fallbackApplied).toBe(true);
  });

  test("HTTP error → deterministic fallback", async () => {
    const fake = async () => new Response("nope", { status: 500 });
    const out = await tailorCv(CV, FACTS, KWS, COVERAGE, {
      deps: { fetchImpl: fake, config: { apiKey: "test", baseUrl: "http://x", model: "m", timeoutMs: 1000 } },
    });
    expect(out.fallbackApplied).toBe(true);
    expect(out.fallbackReason).toBe("http_error");
  });
});
