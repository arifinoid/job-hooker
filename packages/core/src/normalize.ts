/**
 * Text normalization + hashing. Used by every connector for consistency,
 * so these are stable domain names (not one-off helpers).
 */
import type { RawJob, NormalizedJob, Seniority } from "./types.ts";

const SENIORITY_RULES: { pattern: RegExp; level: Seniority }[] = [
  { pattern: /\b(intern|internship|trainee|apprentice)\b/i, level: "junior" },
  { pattern: /\b(entry[- ]level|graduate|fresh)\b/i, level: "junior" },
  { pattern: /\b(junior|jr\.?|sde\s?1|i{1}\b)\b/i, level: "junior" },
  { pattern: /\b(staff|principal|architect|distinguished)\b/i, level: "principal" },
  { pattern: /\b(head|director|vp|chief|cto|manager|lead|leader)\b/i, level: "lead" },
  { pattern: /\b(senior|sr\.?|sde\s?(3|4)|iii)\b/i, level: "senior" },
];

/** Company name from raw text; "Michael Page logo" → "michael page". */
export function normalizeCompany(value: string | undefined): string {
  if (!value) return "";
  return value
    .replace(/\s+logo$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function normalizeTitle(value: string): string {
  return value
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ") // drop "(m/f/d)", "(remote)"
    .replace(/\b(h\/f|m\/f\/d|m\/w\/d|f\/m\/d)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** "Dubai, UAE" and "Dubai" must match during dedupe → take the first segment. */
export function normalizeLocation(value: string | undefined): string {
  if (!value) return "";
  const firstSegment = value.split(",")[0] ?? "";
  return firstSegment
    .toLowerCase()
    .replace(/\b(metropolitan area|area|city)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Seniority from the title; the source may override it with a more accurate value. */
export function inferSeniority(title: string): Seniority | undefined {
  for (const rule of SENIORITY_RULES) {
    if (rule.pattern.test(title)) return rule.level;
  }
  return undefined;
}

/** Map a raw career-level label (e.g. Bayt "Management") → Seniority. */
export function mapCareerLevel(label: string | undefined): Seniority | undefined {
  if (!label) return undefined;
  const value = label.toLowerCase();
  if (value.includes("management") || value.includes("executive")) return "lead";
  if (value.includes("senior")) return "senior";
  if (value.includes("mid")) return "mid";
  if (value.includes("junior") || value.includes("entry") || value.includes("fresh")) return "junior";
  return undefined;
}

/** Normalize description text so the hash stays stable across whitespace differences. */
export function descriptionHash(description: string | undefined): string {
  const normalized = (description ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return new Bun.CryptoHasher("sha256").update(normalized).digest("hex");
}

const HTML_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  "#39": "'", "#x27": "'", "#x2F": "/", "#47": "/",
};

/** HTML → plain text. Used by connectors (Greenhouse sends escaped content) and the renderer. */
export function htmlToText(html: string | undefined): string {
  if (!html) return "";
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#?\w+;/g, (m) => HTML_ENTITIES[m.slice(1, -1).toLowerCase()] ?? m)
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Cross-source dedupe key (FR-JOB-3).
 * Deliberately does NOT use the description: two boards often truncate the same
 * job differently, while company+title+location stay stable.
 * Precision comes first (AC2): similar titles at different companies are NOT
 * considered equal. When the company is unknown, the key is made unique per
 * source+id — otherwise all company-less jobs with the same title would be
 * merged incorrectly.
 */
export function dedupeKey(
  companyNorm: string,
  titleNorm: string,
  locationNorm: string,
  fallback?: { source: string; sourceJobId: string },
): string {
  const basis =
    companyNorm.length > 0
      ? `${companyNorm}|${titleNorm}|${locationNorm}`
      : `unknown|${fallback?.source ?? "?"}|${fallback?.sourceJobId ?? "?"}`;
  return new Bun.CryptoHasher("sha256").update(basis).digest("hex").slice(0, 32);
}

export function normalizeJob(input: RawJob): NormalizedJob {
  const companyNorm = normalizeCompany(input.company);
  const titleNorm = normalizeTitle(input.title);
  const locationNorm = normalizeLocation(input.location);
  return {
    ...input,
    titleNorm,
    companyNorm,
    locationNorm,
    descriptionHash: descriptionHash(input.description),
    dedupeKey: dedupeKey(companyNorm, titleNorm, locationNorm, {
      source: input.source,
      sourceJobId: input.sourceJobId,
    }),
    seniority: input.seniority ?? inferSeniority(input.title),
  };
}

/** Round to two decimals; used by scores and rates so they stay stable in JSON. */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
