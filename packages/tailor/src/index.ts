/**
 * Tailoring: select relevant facts → (optionally) polish with the LLM → verify → assemble the CV.
 *
 * The order matters: the verifier is CALLED AFTER the LLM and its result is binding.
 * Without an API key, `tailorCv` still produces a useful CV via the
 * deterministic path (facts ordered by keyword match) — it does not fail.
 */
import type { CvFact, CoverageReport, Keyword, MasterCv, TailorResult, Violation } from "@jh/core";
import { complete } from "@jh/llm";
import type { LlmDeps } from "@jh/llm";
import { verifyTailoredCv } from "./verify.ts";

export * from "./verify.ts";

function termIn(fact: CvFact, keyword: Keyword): boolean {
  const hay = `${fact.text}`.toLowerCase();
  if (hay.includes(keyword.termNorm)) return true;
  // Match on the word stem (enough for "cache"/"caching").
  const stem = keyword.termNorm.replace(/(ing|ed|es|s)$/i, "");
  return stem.length > 3 && hay.includes(stem);
}

export interface SelectOptions {
  /** How many bullets per experience entry to keep. */
  maxBulletsPerRole?: number;
  maxSkills?: number;
}

export interface Selection {
  facts: CvFact[];
  /** Ids of the selected facts, with their relevance scores (for FR-TAILOR-4 auditing). */
  scored: { factId: string; score: number; matched: string[] }[];
}

/**
 * Deterministic selector. Produces the bullet order most relevant to the
 * job posting, without changing its content at all.
 */
export function selectFacts(
  facts: CvFact[],
  keywords: Keyword[],
  options: SelectOptions = {},
): Selection {
  const maxBullets = options.maxBulletsPerRole ?? 5;

  const scored = facts.map((fact) => {
    const matched: string[] = [];
    let score = 0;
    for (const kw of keywords) {
      if (termIn(fact, kw)) {
        matched.push(kw.term);
        score += kw.weight;
      }
    }
    // Facts containing numbers rank slightly higher: measured results are stronger in a CV.
    if (fact.numbers.length > 0) score += 0.5;
    return { factId: fact.id, score: Math.round(score * 100) / 100, matched };
  });

  const scoreOf = new Map(scored.map((s) => [s.factId, s.score]));

  // Bullets are grouped per role (provenance.section = "experience[i].bullets").
  const byRole = new Map<string, CvFact[]>();
  const others: CvFact[] = [];
  for (const fact of facts) {
    if (fact.kind === "bullet" && fact.provenance.section.startsWith("experience[")) {
      const roleKey = fact.provenance.section.split(".")[0]!;
      const list = byRole.get(roleKey) ?? [];
      list.push(fact);
      byRole.set(roleKey, list);
    } else {
      others.push(fact);
    }
  }

  const selected: CvFact[] = [];
  for (const [, list] of byRole) {
    const sorted = [...list].sort(
      (a, b) => (scoreOf.get(b.id) ?? 0) - (scoreOf.get(a.id) ?? 0),
    );
    selected.push(...sorted.slice(0, Math.max(1, maxBullets)));
  }
  selected.push(...others);

  const keepIds = new Set(selected.map((f) => f.id));
  return {
    facts: selected,
    scored: scored.filter((s) => keepIds.has(s.factId)),
  };
}

/** Build a new MasterCv from the selected facts, preserving the original text exactly. */
export function rebuildCv(masterCv: MasterCv, selection: Selection): {
  data: MasterCv;
  factMap: Record<string, string>;
} {
  const factMap: Record<string, string> = {};
  const bySection = new Map<string, CvFact[]>();
  for (const fact of selection.facts) {
    const key = fact.provenance.section;
    const list = bySection.get(key) ?? [];
    list.push(fact);
    bySection.set(key, list);
  }

  const experience = masterCv.experience.map((exp, i) => {
    const bulletFacts = bySection.get(`experience[${i}].bullets`) ?? [];
    const bullets = bulletFacts.map((f) => {
      factMap[`experience[${i}].bullets`] = factMap[`experience[${i}].bullets`] ?? f.id;
      return f.text;
    });
    return { ...exp, bullets };
  });

  const summaryFact = selection.facts.find((f) => f.provenance.section === "summary");
  if (summaryFact) factMap.summary = summaryFact.id;

  return {
    data: { ...masterCv, experience },
    factMap,
  };
}

export interface TailorOptions extends SelectOptions {
  deps?: LlmDeps;
  /** true = force the deterministic path even when an API key is available (for tests). */
  deterministicOnly?: boolean;
}

export interface TailorOutcome extends TailorResult {
  /** Why the deterministic path was used, when it was. */
  fallbackReason?: string;
  llmUsed: boolean;
}

export async function tailorCv(
  masterCv: MasterCv,
  facts: CvFact[],
  keywords: Keyword[],
  coverage: CoverageReport,
  options: TailorOptions = {},
): Promise<TailorOutcome> {
  const selection = selectFacts(facts, keywords, options);
  const rebuilt = rebuildCv(masterCv, selection);

  // Facts that are genuinely missing are reported as-is — never filled in by the LLM (FR-ATS-2).
  const gaps = coverage.items.filter((i) => i.bucket === "missing").map((i) => i.term);
  void gaps;

  if (options.deterministicOnly) {
    return {
      data: rebuilt.data,
      factMap: rebuilt.factMap,
      diffSummary: diffSummary(masterCv, rebuilt.data),
      violations: [],
      fallbackApplied: true,
      fallbackReason: "deterministicOnly",
      llmUsed: false,
    };
  }

  const prompt = buildPrompt(rebuilt.data, keywords, coverage);
  const result = await complete(
    {
      task: "tailor-cv-bullets",
      temperature: 0.2,
      maxTokens: 1500,
      messages: [
        {
          role: "system",
          content:
            "You rewrite CV resume bullets to emphasise the job's keywords. HARD RULES:\n" +
            "1. NEVER invent numbers, metrics, companies, universities, or technologies.\n" +
            "2. Keep every number EXACTLY as in the source bullet.\n" +
            "3. Keep the same meaning; only rephrase wording and ordering.\n" +
            "4. Do not upgrade seniority in titles.\n" +
            "Return JSON only: {\"bullets\": {\"experience[0].bullets\": [\"...\"]}} keyed by the section ids given.",
        },
        { role: "user", content: prompt },
      ],
    },
    options.deps,
  );

  if (!result.ok) {
    return {
      data: rebuilt.data,
      factMap: rebuilt.factMap,
      diffSummary: diffSummary(masterCv, rebuilt.data),
      violations: [],
      fallbackApplied: true,
      fallbackReason: result.reason,
      llmUsed: false,
    };
  }

  const parsed = parseBullets(result.text);
  if (!parsed) {
    // The response cannot be parsed: 0 changes is better than guessing.
    return {
      data: rebuilt.data,
      factMap: rebuilt.factMap,
      diffSummary: diffSummary(masterCv, rebuilt.data),
      violations: [],
      fallbackApplied: true,
      fallbackReason: "unparseable_llm_response",
      llmUsed: true,
    };
  }
  const candidate: MasterCv = applyBullets(rebuilt.data, parsed);
  const outcome = verifyTailoredCv(candidate, facts);

  if (outcome.blocked) {
    // The LLM result is DISCARDED ENTIRELY. There is no partial application — see the notes in verify.ts.
    return {
      data: rebuilt.data,
      factMap: rebuilt.factMap,
      diffSummary: diffSummary(masterCv, rebuilt.data),
      violations: outcome.violations,
      fallbackApplied: true,
      fallbackReason: "verifier_blocked",
      llmUsed: true,
    };
  }

  return {
    data: candidate,
    factMap: rebuilt.factMap,
    diffSummary: diffSummary(masterCv, candidate),
    violations: outcome.violations,
    fallbackApplied: false,
    llmUsed: true,
  };
}

function buildPrompt(cv: MasterCv, keywords: Keyword[], coverage: CoverageReport): string {
  const must = keywords.filter((k) => k.kind === "must").map((k) => k.term);
  return JSON.stringify(
    {
      target_keywords: must,
      missing: coverage.items.filter((i) => i.bucket === "missing").map((i) => i.term),
      experience: cv.experience.map((e, i) => ({ id: `experience[${i}].bullets`, title: e.title, company: e.company, bullets: e.bullets })),
    },
    null,
    2,
  );
}

function parseBullets(text: string): Record<string, string[]> | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = fenced?.[1] ?? text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const obj = JSON.parse(body.slice(start, end + 1)) as { bullets?: Record<string, unknown> };
    if (!obj.bullets || typeof obj.bullets !== "object") return null;
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(obj.bullets)) {
      if (Array.isArray(v) && v.every((x) => typeof x === "string")) out[k] = v as string[];
    }
    return Object.keys(out).length > 0 ? out : null;
  } catch {
    return null;
  }
}

function applyBullets(cv: MasterCv, bullets: Record<string, string[]>): MasterCv {
  return {
    ...cv,
    experience: cv.experience.map((exp, i) => {
      const replacement = bullets[`experience[${i}].bullets`];
      return replacement ? { ...exp, bullets: replacement } : exp;
    }),
  };
}

export function diffSummary(before: MasterCv, after: MasterCv): TailorResult["diffSummary"] {
  const beforeBullets = before.experience.flatMap((e) => e.bullets);
  const afterBullets = after.experience.flatMap((e) => e.bullets);
  const beforeSet = new Set(beforeBullets);
  const afterSet = new Set(afterBullets);
  return {
    added: afterBullets.filter((b) => !beforeSet.has(b)),
    removed: beforeBullets.filter((b) => !afterSet.has(b)),
    reordered:
      beforeBullets.length === afterBullets.length &&
      beforeBullets.some((b, i) => b !== afterBullets[i]),
  };
}

export type { Violation };
