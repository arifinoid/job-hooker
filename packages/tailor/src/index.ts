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
  // These are the bullets the LLM may rewrite (the most relevant ones per role).
  // The remaining bullets are kept verbatim in the final CV, so nothing is lost.
  const maxBullets = options.maxBulletsPerRole ?? FOCUS_BULLETS_PER_ROLE;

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
  /** Why the deterministic path was used (defaults to "deterministicOnly"). */
  deterministicReason?: string;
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

  // The bullets the LLM does not touch stay in the CV, verbatim, after the
  // rewritten ones. Dropping them would silently remove content from the CV.
  const keptBullets = keepUntouchedBullets(masterCv, rebuilt.data);

  // Facts that are genuinely missing are reported as-is — never filled in by the LLM (FR-ATS-2).
  const gaps = coverage.items.filter((i) => i.bucket === "missing").map((i) => i.term);
  void gaps;

  if (options.deterministicOnly) {
    const data = withKeptBullets(rebuilt.data, keptBullets);
    return {
      data,
      factMap: rebuilt.factMap,
      diffSummary: diffSummary(masterCv, data),
      violations: [],
      fallbackApplied: true,
      fallbackReason: options.deterministicReason ?? "deterministicOnly",
      llmUsed: false,
    };
  }

  // Tech spec §7: a rejected answer is retried at most twice with a stricter
  // instruction. Only after that the deterministic path is used.
  let feedback: PromptFeedback | undefined;
  let lastViolations: Violation[] = [];
  let lastReason = "verifier_blocked";

  for (let attempt = 1; attempt <= MAX_LLM_ATTEMPTS; attempt++) {
    const prompt = buildPrompt(rebuilt.data, keywords, coverage, feedback);
    const result = await complete(
      {
        task: "tailor-cv-bullets",
        temperature: attempt === 1 ? 0.2 : 0,
        // Reasoning models spend tokens before the JSON; too small a budget truncates
        // the answer and silently falls back to the deterministic path.
        maxTokens: 4000,
        messages: [
          {
            role: "system",
            content:
              "You rewrite CV resume bullets to emphasise the job's keywords. " +
              "Output ONE JSON object and nothing else: no preamble, no commentary, no markdown fence. " +
              "HARD RULES:\n" +
              "1. NEVER invent numbers, metrics, companies, universities, or technologies.\n" +
              "2. Keep every number EXACTLY as in the source bullet.\n" +
              "3. Keep the same meaning; only rephrase wording and ordering.\n" +
              "4. Do not upgrade seniority in titles.\n" +
              "5. NEVER translate, translate-like reword, or rename proper nouns: " +
              "company names, university names, product and technology names must be copied " +
              "EXACTLY as they appear in the source bullet.\n" +
              "6. Prefer minimal edits: keep the original wording and only surface the target keywords.\n" +
              "Return JSON only: {\"bullets\": {\"experience[0].bullets\": [\"...\"]}} keyed by the section ids given.",
          },
          { role: "user", content: prompt },
        ],
      },
      options.deps,
    );

    if (!result.ok) {
      // The provider itself failed: retrying will not help.
      const data = withKeptBullets(rebuilt.data, keptBullets);
      return {
        data,
        factMap: rebuilt.factMap,
        diffSummary: diffSummary(masterCv, data),
        violations: [],
        fallbackApplied: true,
        fallbackReason: result.reason,
        llmUsed: false,
      };
    }

    const parsed = parseBullets(result.text);
    if (!parsed) {
      // The response cannot be parsed: ask again, the model may have rambled.
      lastReason = "unparseable_llm_response";
      feedback = {
        reason: lastReason,
        details: ["The previous answer was not valid JSON with a \"bullets\" object."],
      };
      continue;
    }

    const candidate: MasterCv = applyBullets(rebuilt.data, parsed);
    const outcome = verifyTailoredCv(candidate, facts);

    if (!outcome.blocked) {
      const data = withKeptBullets(candidate, keptBullets);
      return {
        data,
        factMap: rebuilt.factMap,
        diffSummary: diffSummary(masterCv, data),
        violations: outcome.violations,
        fallbackApplied: false,
        llmUsed: true,
      };
    }

    // The LLM result is DISCARDED ENTIRELY. There is no partial application — see the notes in verify.ts.
    lastViolations = outcome.violations;
    lastReason = "verifier_blocked";
    feedback = {
      reason: lastReason,
      details: outcome.violations.map((v) => `${v.kind}: ${v.detail}`),
    };
  }

  const fallbackData = withKeptBullets(rebuilt.data, keptBullets);
  return {
    data: fallbackData,
    factMap: rebuilt.factMap,
    diffSummary: diffSummary(masterCv, fallbackData),
    violations: lastViolations,
    fallbackApplied: true,
    fallbackReason: lastReason,
    llmUsed: true,
  };
}

/** Initial attempt + 2 retries, as specified in the tech spec (§7). */
const MAX_LLM_ATTEMPTS = 3;

/** How many bullets per role the LLM is asked to rewrite. The rest stay verbatim. */
const FOCUS_BULLETS_PER_ROLE = 5;

export interface PromptFeedback {
  /** Why the previous attempt was rejected. */
  reason: string;
  /** Details of the violations, so the model can fix exactly those. */
  details: string[];
}

/**
 * Returns the bullets of every role that the selection did not pick, so they can
 * be appended to the tailored CV unchanged.
 */
function keepUntouchedBullets(
  masterCv: MasterCv,
  rebuiltCv: MasterCv,
): Map<number, string[]> {
  const byRole = new Map<number, string[]>();
  for (const [roleIndex, exp] of (masterCv.experience ?? []).entries()) {
    const rebuiltRole = rebuiltCv.experience[roleIndex];
    if (!rebuiltRole) continue;
    const selectedText = new Set(rebuiltRole.bullets);
    const remaining = (exp.bullets ?? []).filter((b) => !selectedText.has(b));
    if (remaining.length > 0) byRole.set(roleIndex, remaining);
  }
  return byRole;
}

/** Appends the untouched bullets to every role of the tailored CV. */
function withKeptBullets(cv: MasterCv, kept: Map<number, string[]>): MasterCv {
  if (kept.size === 0) return cv;
  return {
    ...cv,
    experience: cv.experience.map((exp, index) => {
      const remaining = kept.get(index);
      return remaining && remaining.length > 0 ? { ...exp, bullets: [...exp.bullets, ...remaining] } : exp;
    }),
  };
}

function buildPrompt(
  cv: MasterCv,
  keywords: Keyword[],
  coverage: CoverageReport,
  feedback?: PromptFeedback,
): string {
  const must = keywords.filter((k) => k.kind === "must").map((k) => k.term);
  return JSON.stringify(
    {
      target_keywords: must,
      missing: coverage.items.filter((i) => i.bucket === "missing").map((i) => i.term),
      experience: cv.experience.map((e, i) => ({ id: `experience[${i}].bullets`, title: e.title, company: e.company, bullets: e.bullets })),
      ...(feedback
        ? {
            rejected_previous_attempt: {
              reason: feedback.reason,
              details: feedback.details,
              instruction:
                "Your previous answer was rejected. Fix exactly the problems listed, " +
                "keep every other bullet unchanged, and answer with the JSON object only.",
            },
          }
        : {}),
    },
    null,
    2,
  );
}

const BULLET_KEY = /^experience\[(\d+)\]\.bullets(?:\[(\d+)\])?$/;

interface ParsedBullets {
  /** Whole-role replacement: "experience[0].bullets" -> ["...","..."]. */
  roles: Record<string, string[]>;
  /** Single-bullet replacement: "experience[0].bullets[2]" -> "...". */
  singles: Record<string, string>;
}

function parseBullets(text: string): ParsedBullets | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = fenced?.[1] ?? text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const obj = JSON.parse(body.slice(start, end + 1)) as { bullets?: Record<string, unknown> };
    if (!obj.bullets || typeof obj.bullets !== "object") return null;

    const roles: Record<string, string[]> = {};
    const singles: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj.bullets)) {
      const match = BULLET_KEY.exec(k);
      if (!match) continue;
      if (Array.isArray(v) && v.every((x) => typeof x === "string")) {
        roles[k] = v as string[];
      } else if (typeof v === "string" && match[2] !== undefined) {
        singles[k] = v;
      }
    }

    // A JSON object that does not touch a single bullet is not usable: treating it
    // as success would hide the failure behind a "successful" tailor run.
    if (Object.keys(roles).length === 0 && Object.keys(singles).length === 0) return null;
    return { roles, singles };
  } catch {
    return null;
  }
}

function applyBullets(cv: MasterCv, parsed: ParsedBullets): MasterCv {
  return {
    ...cv,
    experience: cv.experience.map((exp, i) => {
      const roleKey = `experience[${i}].bullets`;
      const replacement = parsed.roles[roleKey];
      if (replacement) return { ...exp, bullets: replacement };

      const bulletIndex = new Map<number, string>();
      for (const [key, value] of Object.entries(parsed.singles)) {
        const match = BULLET_KEY.exec(key);
        if (!match || Number(match[1]) !== i) continue;
        bulletIndex.set(Number(match[2]), value);
      }
      if (bulletIndex.size === 0) return exp;

      const bullets = [...exp.bullets];
      for (const [index, value] of bulletIndex) {
        if (index >= 0 && index < bullets.length) bullets[index] = value;
      }
      return { ...exp, bullets };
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
