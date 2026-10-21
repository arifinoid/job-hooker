/**
 * CV parser → MasterCv + atomic facts.
 *
 * This is the most fragile part of the whole system, so the strategy is:
 * - If there is a JSON Resume, use it (structured, no guessing needed).
 * - For plain text: use a LIMITED list of headings, and if that fails, DO NOT guess.
 *   `parseable: false` is better than a wrong master CV (tech spec §7.1).
 */
import type {
  Certification,
  Contact,
  CvFact,
  Education,
  Experience,
  FactKind,
  MasterCv,
  Project,
} from "@jh/core";
import type { SourceKind } from "./extract.ts";

export const PARSER_VERSION = "0.3.0";

export interface ParseOptions {
  now?: Date;
}

export interface ParseResult {
  masterCv: MasterCv;
  facts: CvFact[];
  /** true when the format is recognised; false = do not use for automatic tailoring. */
  parseable: boolean;
  warnings: string[];
}

/** Section headings. Deliberately a closed list: unknown headings are ignored, not guessed. */
const SECTION_ALIASES: Record<string, string> = {
  summary: "summary", "professional summary": "summary", profile: "summary", about: "summary", objective: "summary",
  experience: "experience", "work experience": "experience", "professional experience": "experience",
  employment: "experience", "work history": "experience",
  education: "education", academic: "education", qualifications: "education",
  skills: "skills", "technical skills": "skills", technologies: "skills", "core competencies": "skills",
  projects: "projects", "selected projects": "projects", "personal projects": "projects",
  certifications: "certifications", certificates: "certifications", licenses: "certifications",
  contact: "contact", "contact information": "contact", details: "contact",
};

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
const PHONE_RE = /(\+?\d[\d\s().-]{7,}\d)/;
const URL_RE = /(https?:\/\/[^\s|,]+|(?:www\.|github\.com\/|linkedin\.com\/in\/)[^\s|,]+)/gi;

const DATE_RANGE_RE =
  /((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4}|\d{4}|\d{1,2}\/\d{4})\s*(?:-|–|—|to)\s*((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4}|\d{4}|\d{1,2}\/\d{4}|present|current|now|sekarang|saat ini)/i;

const NUMBER_RE = /(?:\$|€|£|usd|idr|rp\.?\s?)?\d[\d.,]*\s?(?:%|k\b|m\b|bn\b|billion|million|juta|miliar|x\b)?/gi;

/** Registered companies as entities: names often look like "Acme Corp"/"PT Foo Bar". */
const ORG_HINT_RE =
  /\b(?:[A-Z][A-Za-z0-9&.'-]*(?:\s+[A-Z][A-Za-z0-9&.'-]*)*\s+(?:Inc|LLC|Ltd|GmbH|Corp|Corporation|Company|Co|Group|Technologies|Technology|Systems|Solutions|Labs|Bank|University|Universitas|Institute|Foundation|Studio|Agency|Consulting|Partner|Partners|Pte|Sdn|Bhd|SA|AG|NV|BV))\b/g;

const SKILL_HINT_RE =
  /\b(?:[A-Z][A-Za-z0-9.+#/-]{1,20}|[A-Z]{2,6})(?:\s+[A-Z][A-Za-z0-9.+#/-]{1,20})*\b/g;

function normalizeHeading(line: string): string | null {
  const cleaned = line.replace(/[^A-Za-z ]/g, "").trim().toLowerCase();
  if (!cleaned || cleaned.length > 40) return null;
  return SECTION_ALIASES[cleaned] ?? null;
}

function isBullet(line: string): boolean {
  return /^\s*[-*•·‣▪–—]\s+/.test(line);
}

/**
 * True when a line ends a sentence, so the next line starts a new bullet.
 * PDF extraction keeps the visual line breaks of a wrapped bullet, so a bullet
 * that continues on the next line usually does NOT end with punctuation.
 */
export function endsSentence(line: string): boolean {
  return /[.!?;][)"'\u2019\u201d]?$/.test(line.trim());
}

/**
 * Appends a continuation line to the previous bullet instead of creating a new
 * one. Without this, a bullet wrapped over two PDF lines becomes two broken
 * bullets (one cut off mid-sentence, one a stray fragment).
 */
function appendContinuation(bullets: string[], line: string): void {
  const previous = bullets[bullets.length - 1];
  if (previous !== undefined && !endsSentence(previous)) {
    bullets[bullets.length - 1] = `${previous} ${line}`.trim();
    return;
  }
  bullets.push(line);
}

function stripBullet(line: string): string {
  return line.replace(/^\s*[-*•·‣▪–—]\s+/, "").trim();
}

function parseMonthYear(value: string): string | undefined {
  const trimmed = value.trim();
  const yearOnly = /^(\d{4})$/.exec(trimmed);
  if (yearOnly) return `${yearOnly[1]}-01`;
  const monthYear = /^([a-z]+)\s+(\d{4})$/i.exec(trimmed);
  if (monthYear) {
    const idx = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"].indexOf(
      monthYear[1]!.slice(0, 3).toLowerCase(),
    );
    if (idx >= 0) return `${monthYear[2]}-${String(idx + 1).padStart(2, "0")}`;
  }
  const slash = /^(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (slash) return `${slash[2]}-${slash[1]!.padStart(2, "0")}`;
  return undefined;
}

function isPresent(value: string): boolean {
  return /^(present|current|now|sekarang|saat ini)$/i.test(value.trim());
}

function splitLines(text: string): string[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/\s+$/g, ""))
    .filter((l, i, arr) => l.trim().length > 0 || (i > 0 && arr[i - 1]!.trim().length > 0));
}

interface Sections {
  [key: string]: string[];
}

/** Split text into sections based on recognised headings. */
export function splitSections(text: string): Sections {
  const sections: Sections = {};
  let current = "_header";
  sections[current] = [];
  for (const line of splitLines(text)) {
    const heading = normalizeHeading(line);
    if (heading) {
      current = heading;
      sections[current] ??= [];
      continue;
    }
    sections[current]!.push(line);
  }
  return sections;
}

function extractContact(header: string[]): Contact {
  // PDFs sometimes insert spaces around "@".
  const blob = header.join("\n").replace(/\s*@\s*/g, "@");
  const email = EMAIL_RE.exec(blob)?.[0];
  const links = [...blob.matchAll(URL_RE)].map((m) => m[0]);
  const withoutEmailAndLinks = blob.replace(EMAIL_RE, " ").replace(URL_RE, " ");
  const phone = PHONE_RE.exec(withoutEmailAndLinks)?.[0]?.trim();
  // Name: first line that is not contact info and contains no separator.
  const name =
    header.find(
      (l) => l.trim() && !EMAIL_RE.test(l) && !PHONE_RE.test(l) && !/https?:\/\//.test(l),
    )?.trim() ?? "";
  return {
    name,
    email,
    phone,
    location: undefined,
    links: links.map((l) => (l.startsWith("http") ? l : `https://${l}`)),
  };
}

interface DateHit {
  start?: string;
  end?: string | null;
  before: string;
  after: string;
}

function findDateRange(line: string): DateHit | null {
  const match = DATE_RANGE_RE.exec(line);
  if (!match || match.index === undefined) return null;
  return {
    start: parseMonthYear(match[1]!),
    end: isPresent(match[2]!) ? null : parseMonthYear(match[2]!),
    before: line.slice(0, match.index).trim(),
    after: line.slice(match.index + match[0].length).trim(),
  };
}

function cleanLabel(value: string): string {
  return value
    .replace(/^[\s|,;:–—-]+/, "")
    .replace(/[\s|,;:–—-]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

const ROLE_RE =
  /\b(?:engineer|developer|manager|analyst|consultant|lead|architect|designer|intern|specialist|director|officer|programmer|administrator|scientist|mentor|founder|owner|head|supervisor|coordinator|qa|devops|sre|teacher|lecturer)\b/i;
const INSTITUTION_RE =
  /\b(?:university|universitas|institute|institut|college|school|politeknik|polytechnic|academy|akademi)\b/i;
const DEGREE_RE =
  /\b(?:bachelor|master|doctor|phd|sarjana|magister|diploma|s1|s2|s3|b\.?sc|m\.?sc|b\.?eng|m\.?eng|associate)\b/i;

/** "Acme, Senior Engineer" / "Acme — Senior Engineer" / "Acme at Senior Engineer" */
function splitCompanyTitle(text: string): [string, string] | null {
  const cleaned = cleanLabel(text);
  if (!cleaned) return null;

  const comma = cleaned.indexOf(",");
  if (comma > 0) {
    const company = cleanLabel(cleaned.slice(0, comma));
    const title = cleanLabel(cleaned.slice(comma + 1));
    if (company && title) return [company, title];
  }

  const dash = /\s+[–—-]\s+/.exec(cleaned);
  if (dash?.index !== undefined && dash.index > 0) {
    const company = cleanLabel(cleaned.slice(0, dash.index));
    const title = cleanLabel(cleaned.slice(dash.index + dash[0].length));
    if (company && title) return [company, title];
  }

  const at = /\s+(?:at|@)\s+/i.exec(cleaned);
  if (at?.index !== undefined && at.index > 0) {
    const company = cleanLabel(cleaned.slice(0, at.index));
    const title = cleanLabel(cleaned.slice(at.index + at[0].length));
    if (company && title) return [company, title];
  }

  return [cleaned, ""];
}

/** Location lines are usually "Jakarta, Indonesia (Hybrid)" or "Remote". */
function looksLikeLocation(line: string | undefined): boolean {
  if (!line) return false;
  const text = line.trim();
  if (!text || isBullet(text) || findDateRange(text)) return false;
  if (ROLE_RE.test(text) || INSTITUTION_RE.test(text)) return false;
  if (/\b(?:remote|hybrid|on-?site)\b/i.test(text)) return true;
  if (/^[A-Z][A-Za-z .'-]{1,40},\s*[A-Z]/.test(text)) return true;
  return /^(?:indonesia|singapore|malaysia|vietnam|thailand|philippines|india|japan|south korea|australia|usa|united states|uk|germany|netherlands|uae|dubai|saudi arabia|qatar)$/i.test(
    text,
  );
}

function experienceFromParts(
  company: string,
  title: string,
  hit: DateHit | null,
  location?: string,
): Experience | null {
  if (!company || !title) return null;
  const cleanedLocation = cleanLabel(location ?? "");
  return {
    company: cleanLabel(company),
    title: cleanLabel(title),
    location: cleanedLocation || undefined,
    start: hit?.start,
    end: hit?.end,
    bullets: [],
  };
}

/** "Acme Corp | Senior Backend Engineer | Dubai | 2021 - Present" */
function parseExperiencePipe(line: string): Experience | null {
  if (!line.includes("|")) return null;
  const parts = line.split("|").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;

  const wholeHit = findDateRange(line);
  const firstHit = findDateRange(parts[0]!);

  // Layout produced by PDF extraction: "Company, Title March 2026 – Present | Jakarta"
  if (firstHit) {
    const split = splitCompanyTitle(firstHit.before);
    if (!split?.[1]) return null;
    const location = cleanLabel(firstHit.after) || parts.slice(1).find((p) => !findDateRange(p));
    return experienceFromParts(split[0], split[1], firstHit, location);
  }

  const [company, rawTitle, ...rest] = parts;
  if (!company || !rawTitle) return null;

  const titleHit = findDateRange(rawTitle);
  const title = titleHit ? cleanLabel(titleHit.before) : rawTitle;
  const hit = findDateRange(rest.join(" ")) ?? wholeHit;
  const location = rest.find((p) => !findDateRange(p) && p.length > 1);
  return experienceFromParts(company, title, hit, location);
}

/** "Jubelio, Full-stack Engineer June 2020 – September 2021" */
function parseExperienceCombined(line: string): Experience | null {
  if (line.includes("|")) return null;
  const hit = findDateRange(line);
  if (!hit || !hit.before) return null;
  const split = splitCompanyTitle(hit.before);
  if (!split?.[1]) return null;
  return experienceFromParts(split[0], split[1], hit, hit.after);
}

interface ExperienceMatch {
  experience: Experience;
  consumed: number;
}

/** Multi-line layout: company / title / date / location. */
function parseExperienceMultiline(lines: string[], start: number): ExperienceMatch | null {
  const limit = Math.min(lines.length, start + 4);
  for (let dateIndex = start + 1; dateIndex < limit; dateIndex++) {
    const hit = findDateRange(lines[dateIndex]!.trim());
    if (!hit) continue;

    const pre = lines.slice(start, dateIndex).map((l) => l.trim()).filter(Boolean);
    if (pre.length === 0) return null;

    let company: string;
    let title: string;
    if (pre.length >= 2) {
      company = pre[0]!;
      title = pre[1]!;
      if (pre.length === 2 && looksLikeLocation(pre[1]!)) {
        const split = splitCompanyTitle(pre[0]!);
        if (!split?.[1]) return null;
        [company, title] = split;
      }
    } else {
      const split = splitCompanyTitle(pre[0]!);
      if (!split?.[1]) return null;
      [company, title] = split;
    }

    // Do not swallow description lines as company/title.
    if (!ROLE_RE.test(title)) return null;

    let location = hit.after || undefined;
    let consumed = dateIndex - start + 1;
    const next = lines[dateIndex + 1]?.trim();
    if (!location && looksLikeLocation(next)) {
      location = next;
      consumed++;
    }
    const experience = experienceFromParts(company, title, hit, location);
    return experience ? { experience, consumed } : null;
  }
  return null;
}

function parseEducationPipe(line: string): Education | null {
  if (!line.includes("|")) return null;
  const parts = line.split("|").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;

  const wholeHit = findDateRange(line);
  // Date/location line without an institution name — let the multi-line parser
  // merge it with the institution line above it.
  if (findDateRange(parts[0]!)) return null;

  const [institution, ...rest] = parts;
  if (!institution) return null;
  const details = rest.filter((p) => !findDateRange(p));
  const degreeLine = details[0];
  const fieldLine = details[1];

  return {
    institution: cleanLabel(institution),
    degree: degreeLine ? cleanLabel(degreeLine).split(/\s+/)[0] : undefined,
    field: degreeLine
      ? cleanLabel(degreeLine).split(/\s+/).slice(1).join(" ") || fieldLine
      : undefined,
    start: wholeHit?.start,
    end: wholeHit?.end ?? undefined,
  };
}

interface EducationMatch {
  education: Education;
  consumed: number;
}

function parseEducationMultiline(lines: string[], start: number): EducationMatch | null {
  const limit = Math.min(lines.length, start + 4);
  for (let dateIndex = start; dateIndex < limit; dateIndex++) {
    const hit = findDateRange(lines[dateIndex]!.trim());
    if (!hit) continue;

    const pre = lines.slice(start, dateIndex).map((l) => l.trim()).filter(Boolean);
    if (pre.length === 0) {
      // Some PDFs place the date/location above the institution name.
      const next = lines[dateIndex + 1]?.trim();
      if (!next || findDateRange(next) || !INSTITUTION_RE.test(next)) return null;
      return {
        education: {
          institution: cleanLabel(next),
          start: hit.start,
          end: hit.end ?? undefined,
        },
        consumed: dateIndex - start + 2,
      };
    }

    const institutionLine =
      pre.find((l) => INSTITUTION_RE.test(l)) ??
      pre.find((l) => !looksLikeLocation(l) && !DEGREE_RE.test(l)) ??
      pre[0];
    if (!institutionLine) return null;

    // "University of Brawijaya , Bachelor of Applied" — the degree may be glued
    // to the institution line, with its continuation on the next line.
    const comma = institutionLine.indexOf(",");
    const afterComma = comma > 0 ? cleanLabel(institutionLine.slice(comma + 1)) : "";
    const inlineDegree = DEGREE_RE.test(afterComma) ? afterComma : undefined;
    const institution = inlineDegree
      ? cleanLabel(institutionLine.slice(0, comma))
      : cleanLabel(institutionLine);

    const degreeContinuation = pre.find(
      (l) => l !== institutionLine && !looksLikeLocation(l) && l.trim().length > 0,
    );
    const extra = lines[dateIndex]!
      .split("|")
      .map((p) => p.trim())
      .filter((p) => p && !findDateRange(p));
    const degreeText =
      [inlineDegree, degreeContinuation].filter(Boolean).join(" ").trim() ||
      extra.find((p) => DEGREE_RE.test(p));

    return {
      education: {
        institution,
        degree: degreeText ? cleanLabel(degreeText).split(/\s+/)[0] : undefined,
        field: degreeText
          ? cleanLabel(degreeText).split(/\s+/).slice(1).join(" ") || undefined
          : undefined,
        start: hit.start,
        end: hit.end ?? undefined,
      },
      consumed: dateIndex - start + 1,
    };
  }
  return null;
}

function parseJsonResume(raw: unknown): ParseResult | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (!("basics" in obj) && !("work" in obj)) return null;

  const basics = (obj.basics ?? {}) as Record<string, unknown>;
  const contact: Contact = {
    name: String(basics.name ?? ""),
    email: typeof basics.email === "string" ? basics.email : undefined,
    phone: typeof basics.phone === "string" ? basics.phone : undefined,
    location:
      typeof basics.location === "object" && basics.location !== null
        ? String((basics.location as Record<string, unknown>).city ?? "") || undefined
        : undefined,
    links: Array.isArray(basics.profiles)
      ? basics.profiles
          .map((p) => String((p as Record<string, unknown>).url ?? ""))
          .filter(Boolean)
      : [],
  };

  const work = Array.isArray(obj.work) ? obj.work : [];
  const experience: Experience[] = work.map((w) => {
    const item = w as Record<string, unknown>;
    const highlights = Array.isArray(item.highlights) ? item.highlights.map(String) : [];
    return {
      company: String(item.name ?? item.company ?? ""),
      title: String(item.position ?? ""),
      location: typeof item.location === "string" ? item.location : undefined,
      start: typeof item.startDate === "string" ? item.startDate : undefined,
      end: typeof item.endDate === "string" ? item.endDate : null,
      bullets: highlights,
    };
  });

  const eduRaw = Array.isArray(obj.education) ? obj.education : [];
  const education: Education[] = eduRaw.map((e) => {
    const item = e as Record<string, unknown>;
    return {
      institution: String(item.institution ?? ""),
      degree: typeof item.studyType === "string" ? item.studyType : undefined,
      field: typeof item.area === "string" ? item.area : undefined,
      start: typeof item.startDate === "string" ? item.startDate : undefined,
      end: typeof item.endDate === "string" ? item.endDate : undefined,
    };
  });

  const skills = Array.isArray(obj.skills)
    ? obj.skills.flatMap((s) => {
        const item = s as Record<string, unknown>;
        return Array.isArray(item.keywords) ? item.keywords.map(String) : [String(item.name ?? "")];
      })
    : [];

  const masterCv: MasterCv = {
    contact,
    summary: typeof basics.summary === "string" ? basics.summary : undefined,
    experience,
    education,
    skills: skills.filter(Boolean),
    projects: Array.isArray(obj.projects)
      ? obj.projects.map((p) => {
          const item = p as Record<string, unknown>;
          return {
            name: String(item.name ?? ""),
            description: String(item.description ?? ""),
            links: typeof item.url === "string" ? [item.url] : [],
          };
        })
      : [],
    certifications: Array.isArray(obj.certificates)
      ? obj.certificates.map((c) => {
          const item = c as Record<string, unknown>;
          return { name: String(item.name ?? ""), issuer: typeof item.issuer === "string" ? item.issuer : undefined, date: typeof item.date === "string" ? item.date : undefined };
        })
      : [],
    meta: { parsedAt: new Date().toISOString(), parserVersion: PARSER_VERSION, sourceKind: "json_resume" },
  };
  return { masterCv, facts: extractFacts(masterCv, "json_resume"), parseable: true, warnings: [] };
}

export function parseCv(text: string, kind: SourceKind, options: ParseOptions = {}): ParseResult {
  if (kind === "json_resume") {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return {
        masterCv: emptyMasterCv(kind, options.now),
        facts: [],
        parseable: false,
        warnings: ["JSON could not be parsed."],
      };
    }
    const parsed = parseJsonResume(raw);
    if (parsed) return parsed;
    return {
      masterCv: emptyMasterCv(kind, options.now),
      facts: [],
      parseable: false,
      warnings: ["JSON does not contain a JSON Resume structure (needs `basics` or `work`)."],
    };
  }

  const sections = splitSections(text);
  const warnings: string[] = [];
  const contact = extractContact(sections._header ?? []);

  const summary = (sections.summary ?? []).join(" ").trim() || undefined;

  const experience: Experience[] = [];
  let currentExp: Experience | null = null;
  // PDF extraction often inserts blank lines between every line.
  // Drop them so multi-line headers stay close together during lookahead.
  const experienceLines = (sections.experience ?? []).filter((l) => l.trim().length > 0);
  for (let i = 0; i < experienceLines.length; ) {
    const line = experienceLines[i]!.trim();
    if (!line) {
      i++;
      continue;
    }

    if (isBullet(line)) {
      const bullet = stripBullet(line);
      if (currentExp && bullet) currentExp.bullets.push(bullet);
      else if (!currentExp) warnings.push(`Bullet without an experience header: "${line.slice(0, 40)}…"`);
      i++;
      continue;
    }

    const header = parseExperiencePipe(line) ?? parseExperienceCombined(line);
    if (header) {
      let consumed = 1;
      if (!header.location && looksLikeLocation(experienceLines[i + 1])) {
        header.location = cleanLabel(experienceLines[i + 1]!);
        consumed++;
      }
      experience.push(header);
      currentExp = header;
      i += consumed;
      continue;
    }

    const multiline = parseExperienceMultiline(experienceLines, i);
    if (multiline) {
      experience.push(multiline.experience);
      currentExp = multiline.experience;
      i += multiline.consumed;
      continue;
    }

    // Description continuation without a bullet: either a wrapped bullet or a
    // plain description line.
    if (currentExp) appendContinuation(currentExp.bullets, line);
    i++;
  }

  const education: Education[] = [];
  const educationLines = (sections.education ?? []).filter((l) => l.trim().length > 0);
  for (let i = 0; i < educationLines.length; ) {
    const line = educationLines[i]!.trim();
    if (!line || isBullet(line)) {
      i++;
      continue;
    }

    const direct = parseEducationPipe(line);
    if (direct) {
      education.push(direct);
      i++;
      continue;
    }

    const multiline = parseEducationMultiline(educationLines, i);
    if (multiline) {
      education.push(multiline.education);
      i += multiline.consumed;
      continue;
    }
    i++;
  }

  const skills: string[] = [];
  for (const line of sections.skills ?? []) {
    for (const chunk of stripBullet(line).split(/[,;·|]/)) {
      const s = chunk.trim();
      if (s) skills.push(s);
    }
  }

  const projects: Project[] = [];
  const certifications: Certification[] = [];
  for (const line of sections.certifications ?? []) {
    const s = stripBullet(line).trim();
    if (!s) continue;
    const [name, issuer] = s.split("|").map((p) => p.trim());
    if (name) certifications.push({ name, issuer });
  }
  for (const line of sections.projects ?? []) {
    const s = stripBullet(line).trim();
    if (!s) continue;
    const [name, ...rest] = s.split("|").map((p) => p.trim());
    if (name) projects.push({ name, description: rest.join(" | "), links: [] });
  }

  // Parseability gate: without contact info OR without experience, the result is not trustworthy.
  const parseable = Boolean(contact.name) && (experience.length > 0 || education.length > 0);
  if (!contact.name) warnings.push("Name not detected in the header.");
  if (experience.length === 0) warnings.push("No work experience detected.");
  if (education.length === 0) warnings.push("No education detected.");
  if (Object.keys(sections).length <= 2) {
    warnings.push("Almost no section headings recognised — the document may be an image or scanned.");
  }

  const masterCv: MasterCv = {
    contact,
    summary,
    experience,
    education,
    skills,
    projects,
    certifications,
    meta: {
      parsedAt: (options.now ?? new Date()).toISOString(),
      parserVersion: PARSER_VERSION,
      sourceKind: kind,
    },
  };

  return { masterCv, facts: extractFacts(masterCv, kind), parseable, warnings };
}

function emptyMasterCv(kind: SourceKind, now?: Date): MasterCv {
  return {
    contact: { name: "", links: [] },
    experience: [],
    education: [],
    skills: [],
    projects: [],
    certifications: [],
    meta: {
      parsedAt: (now ?? new Date()).toISOString(),
      parserVersion: PARSER_VERSION,
      sourceKind: kind,
    },
  };
}

/** Entities mentioned in the text (for the anti-fabrication verifier). */
export function extractEntities(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(ORG_HINT_RE)) found.add(m[0].trim());
  // Product/tech names written in title case.
  for (const m of text.matchAll(SKILL_HINT_RE)) {
    const token = m[0].trim();
    if (token.length >= 2 && token.length <= 30) found.add(token);
  }
  return [...found];
}

export function extractNumbers(text: string): string[] {
  return [...text.matchAll(NUMBER_RE)]
    .map((m) => m[0].trim())
    .filter((s) => /\d/.test(s) && s.length <= 20);
}

/**
 * Atomic facts = the smallest reusable unit for a tailored CV.
 * Tailoring may only change words, never numbers/entities (FR-TAILOR-3).
 */
export function extractFacts(masterCv: MasterCv, kind: SourceKind): CvFact[] {
  const facts: CvFact[] = [];
  const masterId = "master";

  const push = (factKind: FactKind, text: string, section: string, index: number) => {
    if (!text.trim()) return;
    facts.push({
      id: `f${facts.length + 1}`,
      masterCvId: masterId,
      kind: factKind,
      text,
      entities: extractEntities(text),
      numbers: extractNumbers(text),
      provenance: { section, index },
    });
  };

  if (masterCv.summary) push("bullet", masterCv.summary, "summary", 0);
  masterCv.experience.forEach((exp, i) => {
    push("role", `${exp.title} @ ${exp.company}`, "experience", i);
    exp.bullets.forEach((b, j) => push("bullet", b, `experience[${i}].bullets`, j));
  });
  masterCv.education.forEach((edu, i) =>
    push("edu", [edu.degree, edu.field, edu.institution].filter(Boolean).join(", "), "education", i),
  );
  masterCv.skills.forEach((s, i) => push("skill", s, "skills", i));
  masterCv.certifications.forEach((c, i) => push("cert", c.name, "certifications", i));
  void kind;
  return facts;
}
