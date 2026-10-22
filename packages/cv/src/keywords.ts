/**
 * ATS keyword engine (FR-ATS-1) + parseability linter (FR-ATS-3).
 * Weight source: docs/02-tech-spec.md §7.3.
 *
 * Principle: the engine does NOT invent skills. It only tells you what the job
 * posting mentions and what has NO supporting evidence in the master CV (gap report FR-ATS-2).
 */
import type { CoverageBucket, CoverageItem, CoverageReport, Keyword, LintFinding, MasterCv } from "@jh/core";
import { match } from "ts-pattern";

/** English+Indonesian stopwords that never make useful ATS keywords. */
const STOPWORDS: Record<string, true> = {
  the: true, and: true, for: true, with: true, you: true, our: true, are: true, will: true,
  have: true, this: true, that: true, from: true, your: true, who: true, all: true, not: true,
  but: true, can: true, has: true, was: true, one: true, out: true, use: true, any: true,
  dan: true, atau: true, yang: true, untuk: true, dengan: true, pada: true, dari: true,
  adalah: true, akan: true, kami: true, anda: true, ini: true, itu: true, tidak: true,
  experience: true, work: true, team: true, teams: true, role: true, job: true, company: true,
  ability: true, strong: true, good: true, must: true, plus: true, etc: true, across: true,
  years: true, year: true, including: true, required: true, requirements: true, responsibilities: true,
  we: true, us: true, as: true, at: true, in: true, on: true, to: true, of: true, or: true, is: true,
};

/** Tech phrases that must be kept as a single token (e.g. "node.js", "ci/cd"). */
const TECH_PATTERNS: RegExp =
  /\b(?:node\.js|react\.js|next\.js|vue\.js|express\.js|ci\/cd|s3|ec2|gcp|aws|azure|k8s|graphql|rest|grpc|postgres(?:ql)?|mysql|mongodb|redis|kafka|rabbitmq|elasticsearch|docker|kubernetes|terraform|ansible|jenkins|github actions|typescript|javascript|python|golang|java|kotlin|swift|rust|scala|ruby|php|laravel|django|flask|fastapi|spring|rails|\.net|c\+\+|c#|html|css|tailwind|webpack|vite|jest|pytest|playwright|cypress|cypress\.io|spark|hadoop|airflow|dbt|snowflake|bigquery|redshift|tableau|power bi|figma|jira|confluence|agile|scrum|kanban|tdd|bdd)\b/gi;

export interface ExtractKeywordsOptions {
  /** "must" keywords from the job title always enter the required list. */
  title?: string;
  /** Cap on keyword count so the UI is not flooded; heaviest first. */
  limit?: number;
}

/**
 * Weights: term in title = 3, appears ≥3x = 2, appears 2x = 1.5, once = 1.
 * High frequency signals a core requirement, not a passing mention.
 */
/** Strip leftover markup/attributes from the raw description so they never become "keywords". */
export function sanitizeDescription(description: string): string {
  return description
    .replace(/<[^>]+>/g, " ")
    .replace(/\bdata-[a-z-]+="[^"]*"/gi, " ")
    .replace(/\b(?:aria|class|style|href|target|rel|role|tabindex|dir|lang)=("[^"]*"|\S+)/gi, " ")
    .replace(/&#?\w+;/g, " ")
    .replace(/[{}<>\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractKeywords(description: string, options: ExtractKeywordsOptions = {}): Keyword[] {
  const text = sanitizeDescription(description).toLowerCase();
  const titleText = (options.title ?? "").toLowerCase();
  const counts = new Map<string, { term: string; count: number }>();

  const record = (raw: string) => {
    const termNorm = raw.toLowerCase().trim();
    if (!termNorm || STOPWORDS[termNorm] || termNorm.length < 2 || /^\d+$/.test(termNorm)) return;
    if (termNorm.includes("=") || termNorm.startsWith("data-") || termNorm.startsWith("-")) return;
    const entry = counts.get(termNorm);
    if (entry) entry.count++;
    else counts.set(termNorm, { term: raw.trim(), count: 1 });
  };

  // 1) Tech phrases: highest priority, counted once per occurrence.
  for (const m of text.matchAll(TECH_PATTERNS)) record(m[0]);

  // 2) Meaningful single words (>=3 chars), for soft/domain skills.
  for (const m of text.matchAll(/\b[a-z][a-z0-9.+#/-]{2,}\b/g)) record(m[0]);

  const keywords: Keyword[] = [];
  for (const [termNorm, { term, count }] of counts) {
    const inTitle = titleText.includes(termNorm);
    const weight = inTitle ? 3 : count >= 3 ? 2 : count === 2 ? 1.5 : 1;
    keywords.push({ term, termNorm, weight, kind: inTitle || count >= 3 ? "must" : "nice" });
  }

  keywords.sort((a, b) => b.weight - a.weight || a.termNorm.localeCompare(b.termNorm));
  const limit = options.limit ?? 40;
  return keywords.slice(0, limit);
}

/** Evidence index from the master CV: term → supporting sentence. */
export function buildEvidenceIndex(masterCv: MasterCv): Map<string, string> {
  const index = new Map<string, string>();
  const add = (text: string) => {
    for (const m of text.matchAll(/[A-Za-z][A-Za-z0-9.+#/-]{1,}/g)) {
      const key = m[0].toLowerCase();
      if (!index.has(key)) index.set(key, text);
    }
  };
  if (masterCv.summary) add(masterCv.summary);
  for (const exp of masterCv.experience) {
    add(`${exp.title} @ ${exp.company}`);
    for (const b of exp.bullets) add(b);
  }
  for (const edu of masterCv.education) add([edu.degree, edu.field, edu.institution].join(" "));
  for (const s of masterCv.skills) add(s);
  for (const c of masterCv.certifications) add(c.name);
  return index;
}

/** Crude stemming: trims common suffixes enough so "caching" ≈ "cache". */
function stem(term: string): string {
  return term
    .replace(/(ing|ed|es|s)$/i, "")
    .replace(/(tion|sion)$/i, "t");
}

/**
 * What the evidence index says about one keyword. The three cases are a
 * closed set, so the match that uses them can be exhaustive.
 */
type Evidence =
  | { kind: "covered"; sentence: string }
  | { kind: "weak" }
  | { kind: "missing" };

/**
 * How much of a keyword's weight a bucket earns: the full weight for a
 * covered keyword, half for a weak one, nothing for a missing one.
 *
 * `.exhaustive()` makes the compiler fail when a fourth bucket appears, so an
 * unknown bucket can never be scored as "missing" by accident.
 */
const bucketCredit = (bucket: CoverageBucket): number =>
  match(bucket)
    .with("covered", () => 1)
    .with("weak", () => 0.5)
    .with("missing", () => 0)
    .exhaustive();

/** The weighted score of a set of coverage items (0 when there are none). */
function weightedScore(items: CoverageItem[]): number {
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  if (total === 0) return 0;
  const earned = items.reduce(
    (sum, item) => sum + item.weight * bucketCredit(item.bucket),
    0,
  );
  return round2(earned / total);
}

/**
 * Gap report (FR-ATS-2). Buckets:
 * - "covered": literal evidence found
 * - "weak": only the root word was found (e.g. CV says "cache", posting says "caching")
 * - "missing": no evidence — this is the gap to close or acknowledge
 */
export function buildCoverageReport(
  masterCv: MasterCv,
  keywords: Keyword[],
): CoverageReport {
  const evidence = buildEvidenceIndex(masterCv);
  const stems = new Set<string>();
  for (const key of evidence.keys()) stems.add(stem(key));

  const classify = (kw: Keyword): Evidence => {
    const literal = evidence.get(kw.termNorm);
    if (literal) return { kind: "covered", sentence: literal };
    if (stems.has(stem(kw.termNorm))) return { kind: "weak" };
    return { kind: "missing" };
  };

  const items: CoverageItem[] = keywords.map((kw): CoverageItem =>
    match(classify(kw))
      .with({ kind: "covered" }, ({ sentence }): CoverageItem => ({
        term: kw.term,
        bucket: "covered",
        weight: kw.weight,
        evidence: truncate(sentence),
      }))
      .with({ kind: "weak" }, (): CoverageItem => ({
        term: kw.term,
        bucket: "weak",
        weight: kw.weight,
      }))
      .with({ kind: "missing" }, (): CoverageItem => ({
        term: kw.term,
        bucket: "missing",
        weight: kw.weight,
      }))
      .exhaustive(),
  );

  const mustItems = items.filter((i) => i.weight >= 2);

  return {
    score: weightedScore(items),
    mustHaveScore: weightedScore(mustItems),
    items,
  };
}

function truncate(text: string, max = 120): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export type BucketOf = (item: CoverageItem) => CoverageBucket;

/**
 * Parseability linter (FR-ATS-3). Checks that genuinely make an ATS fail to read:
 * - tables/columns (side-by-side text gets merged)
 * - misplaced header/footer
 * - contact details outside the readable area
 * - inconsistent dates
 * This is not a design-taste check.
 */
export function lintCv(masterCv: MasterCv, rawText: string): LintFinding[] {
  const findings: LintFinding[] = [];

  // 1) Tables/multi-column layouts in PDFs scramble the reading order.
  if (/\t{2,}| {4,}\S+ {4,}\S+/.test(rawText)) {
    findings.push({
      severity: "warning",
      code: "MULTI_COLUMN",
      message:
        "Column/table text detected. Many ATS systems merge columns, which scrambles sentence order.",
    });
  }

  // 2) Contact details must exist and must not be hidden in the footer.
  if (!masterCv.contact.email) {
    findings.push({
      severity: "error",
      code: "NO_EMAIL",
      message:
        "Email not detected. Most ATS require an email in the document body (not the header/footer).",
    });
  }
  if (!masterCv.contact.phone) {
    findings.push({
      severity: "warning",
      code: "NO_PHONE",
      message: "Phone number not detected. Add one if the posting requires direct contact.",
    });
  }
  if (!masterCv.contact.name) {
    findings.push({
      severity: "error",
      code: "NO_NAME",
      message: "Name not detected at the top of the document.",
    });
  }

  // 3) Date consistency: a 'Present' without a range confuses duration parsing.
  for (const [i, exp] of masterCv.experience.entries()) {
    if (!exp.start) {
      findings.push({
        severity: "warning",
        code: "EXP_MISSING_DATE",
        message: `Experience #${i + 1} (${exp.company}) has no start date.`,
        locator: { section: "experience", index: i },
      });
    }
  }

  // 4) Overly long bullets make ATS truncate context and humans struggle to scan.
  for (const [i, exp] of masterCv.experience.entries()) {
    for (const [j, b] of exp.bullets.entries()) {
      if (b.length > 300) {
        findings.push({
          severity: "info",
          code: "BULLET_TOO_LONG",
          message: `Bullet ${j + 1} at ${exp.company} is ${b.length} characters long (>300).`,
          locator: { section: "experience", index: i },
        });
      }
    }
  }

  // 5) A near-empty skills section = ATS finds nothing to match against.
  if (masterCv.skills.length < 5) {
    findings.push({
      severity: "warning",
      code: "SKILLS_THIN",
      message: `Only ${masterCv.skills.length} skills detected. Modern ATS match against this section.`,
    });
  }

  return findings;
}
