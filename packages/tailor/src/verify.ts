/**
 * Anti-fabrication verifier (FR-TAILOR-3). This is a hard gate, not advice.
 *
 * Principles held:
 * - EVERY number in the resulting CV must exist in the source facts (numbers cannot be paraphrased).
 * - Large entities (institution/university/company names with suffixes) must have a source.
 * - Role titles/seniority must not escalate (mid → senior = blocking).
 * - If there is a blocking violation: the LLM result is DISCARDED ENTIRELY and the original CV
 *   is used as-is. There is no "partial application": changing half the bullets is more dangerous
 *   than changing nothing at all, because the user cannot tell which ones were applied.
 */
import type { CvFact, MasterCv, Violation } from "@jh/core";

/** Organization suffixes strong enough to require entity verification. */
const ORG_SUFFIX_RE =
  /\b([A-Z][A-Za-z0-9&.'-]*(?:\s+[A-Z][A-Za-z0-9&.'-]*)*\s+(?:Inc|LLC|Ltd|GmbH|Corp|Corporation|Company|Group|Technologies|Technology|Systems|Solutions|Labs|Bank|University|Universitas|Institute|Foundation|Studio|Agency|Consulting|Partners|Pte|Sdn|Bhd))\b/g;

const SENIORITY_LADDER = ["intern", "junior", "mid", "senior", "staff", "lead", "principal", "head", "director", "vp"] as const;

function seniorityRank(title: string): number {
  const lower = title.toLowerCase();
  // "staff" is ambiguous (staff engineer = senior, "staff member" = neutral); only count
  // it when it stands alone as a role level word.
  for (let i = SENIORITY_LADDER.length - 1; i >= 0; i--) {
    const level = SENIORITY_LADDER[i]!;
    if (level === "staff") {
      if (/\bstaff\s+(engineer|software|sre|architect)/.test(lower)) return i;
      continue;
    }
    if (new RegExp(`\\b${level}\\b`).test(lower)) return i;
  }
  return SENIORITY_LADDER.indexOf("mid");
}

/**
 * Normalize numbers to a canonical form: digits + unit.
 * "65%", "65 %", "$2M", "2,000", "3x" → "65%", "65%", "2m", "2000", "3x".
 * Important: the unit is PRESERVED, because "65" (without %) and "65%" are different claims,
 * while "1,000" and "1000" are the same number.
 */
export function canonicalNumber(raw: string): string {
  const lower = raw.toLowerCase().replace(/\s+/g, "");
  const digits = lower.replace(/[^\d.,]/g, "").replace(/,/g, "");
  const unit = /%/.test(lower) ? "%" : /x$/.test(lower) ? "x" : /([kmb])$/.exec(lower)?.[1] ?? "";
  // Drop meaningless decimal zeros: "40.0" == "40".
  const normalized = digits.replace(/\.0+$/, "");
  return `${normalized}${unit}`;
}

function numberSet(numbers: string[]): Set<string> {
  const set = new Set<string>();
  for (const n of numbers) {
    const canonical = canonicalNumber(n);
    if (canonical) set.add(canonical);
    // Keep a digits-only form as a fallback so "$2,000" matches "2000".
    const bare = canonical.replace(/[^\d.]/g, "");
    if (bare) set.add(bare);
  }
  return set;
}

export interface VerifyOptions {
  /** Entities allowed to appear even when absent from the facts (e.g. technology names from the skill profile). */
  allowlist?: string[];
}

export interface VerifyOutcome {
  violations: Violation[];
  /** true = do not use the LLM result at all */
  blocked: boolean;
}

export function verifyTailoredCv(
  tailored: MasterCv,
  facts: CvFact[],
  options: VerifyOptions = {},
): VerifyOutcome {
  const violations: Violation[] = [];

  const factTexts = facts.map((f) => f.text);
  const allowedNumbers = numberSet(facts.flatMap((f) => f.numbers));
  const allowlist = new Set((options.allowlist ?? []).map((s) => s.toLowerCase()));
  const factEntitySet = new Set(
    facts.flatMap((f) => f.entities.map((e) => e.toLowerCase().trim())),
  );
  const factsBlob = factTexts.join("\n").toLowerCase();

  const allTexts: string[] = [
    ...(tailored.summary ? [tailored.summary] : []),
    ...tailored.experience.flatMap((e) => [e.title, e.company, ...e.bullets]),
    // Education fields are checked one by one: joining them creates fake entity
    // names ("...Sciences and Technologies" + "University of Brawijaya" would
    // otherwise look like an organisation called "Technologies University").
    ...tailored.education.flatMap((e) => [e.degree, e.field, e.institution].filter(Boolean) as string[]),
    ...tailored.skills,
    ...tailored.certifications.map((c) => c.name),
  ];

  // 1) Numbers: every resulting number must exist in the source. This is the most important check —
  //    LLMs most often invent percentages.
  for (const text of allTexts) {
    for (const m of text.matchAll(/[$€£]?\d[\d.,]*\s?(?:%|x\b|[kmb]\b)?/gi)) {
      const raw = m[0];
      const canonical = canonicalNumber(raw);
      const bare = canonical.replace(/[^\d.]/g, "");
      if (allowedNumbers.has(canonical) || (bare && allowedNumbers.has(bare))) continue;
      // Blocking when the number carries a unit/quantity/currency or has ≥2 digits.
      // "$2M", "95%", "1.22" = a measured claim → blocking. "Kubernetes 1" could be
      // part of a version name → non-blocking warning.
      const hasUnitOrCurrency = /[%xkmb]$/i.test(canonical) || /[$€£]/.test(raw);
      const blocking =
        hasUnitOrCurrency || bare.replace(/\D/g, "").length >= 2 || bare.includes(".");
      violations.push({
        kind: "unknown_number",
        detail: `Number "${raw}" does not exist in the source facts.`,
        rejectedText: text.slice(0, 200),
        blocking,
      });
    }
  }

  // 2) Entities with an organization suffix: must have a source.
  for (const text of allTexts) {
    for (const m of text.matchAll(ORG_SUFFIX_RE)) {
      const entity = m[0].trim();
      if (factEntitySet.has(entity.toLowerCase()) || factsBlob.includes(entity.toLowerCase())) continue;
      if (allowlist.has(entity.toLowerCase())) continue;
      // A phrase like "Sciences and Technologies" is a subject, not an
      // organisation: "and" inside the candidate means two unrelated words met.
      if (/\band\b/i.test(entity)) continue;
      violations.push({
        kind: "unknown_entity",
        detail: `Entity "${entity}" does not exist in the source facts.`,
        rejectedText: text.slice(0, 200),
        blocking: true,
      });
    }
  }

  // 3) Seniority inflation: the new role title must not be higher than its source.
  const sourceRoles = facts.filter((f) => f.kind === "role");
  const maxSourceRank = sourceRoles.reduce(
    (max, f) => Math.max(max, seniorityRank(f.text)),
    Number.NEGATIVE_INFINITY,
  );
  for (const exp of tailored.experience) {
    const rank = seniorityRank(exp.title);
    if (Number.isFinite(maxSourceRank) && rank > maxSourceRank) {
      violations.push({
        kind: "seniority_inflation",
        detail: `Title "${exp.title}" (level ${SENIORITY_LADDER[rank]}) exceeds the highest level in the source (${SENIORITY_LADDER[maxSourceRank]}).`,
        rejectedText: exp.title,
        blocking: true,
      });
    }
  }

  return { violations, blocked: violations.some((v) => v.blocking) };
}
