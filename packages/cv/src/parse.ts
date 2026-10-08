/**
 * Parser CV → MasterCv + fakta atomik.
 *
 * Ini bagian paling rapuh di seluruh sistem, jadi strateginya:
 * - Kalau ada JSON Resume, pakai itu (terstruktur, tidak perlu menebak).
 * - Kalau teks: pakai daftar heading TERBATAS, dan kalau gagal, JANGAN menebak.
 *   `parseable: false` lebih baik daripada master CV yang salah (tech spec §7.1).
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

export const PARSER_VERSION = "0.1.0";

export interface ParseOptions {
  now?: Date;
}

export interface ParseResult {
  masterCv: MasterCv;
  facts: CvFact[];
  /** true bila format dikenali; false = jangan dipakai untuk tailoring otomatis. */
  parseable: boolean;
  warnings: string[];
}

/** Heading section. Sengaja daftar tertutup: heading tak dikenal diabaikan, bukan ditebak. */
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

/** Perusahaan terdaftar sebagai entitas: nama sering bergaya "Acme Corp"/"PT Foo Bar". */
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

/** Pecah teks menjadi section berdasarkan heading yang dikenal. */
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
  const blob = header.join("\n");
  const email = EMAIL_RE.exec(blob)?.[0];
  const links = [...blob.matchAll(URL_RE)].map((m) => m[0]);
  const withoutEmailAndLinks = blob.replace(EMAIL_RE, " ").replace(URL_RE, " ");
  const phone = PHONE_RE.exec(withoutEmailAndLinks)?.[0]?.trim();
  // Nama: baris pertama yang bukan kontak dan tidak memuat pemisah.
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

/** Header pengalaman: "Acme Corp | Senior Backend Engineer | Dubai | 2021 - Present" */
function parseExperienceHeader(line: string): Experience | null {
  const parts = line.split("|").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const [company, title, ...rest] = parts;
  if (!company || !title) return null;
  let start: string | undefined;
  let end: string | null | undefined;
  let location: string | undefined;

  const dateMatch = DATE_RANGE_RE.exec(rest.join(" "));
  if (dateMatch) {
    start = parseMonthYear(dateMatch[1]!);
    end = isPresent(dateMatch[2]!) ? null : parseMonthYear(dateMatch[2]!);
  } else {
    // Mungkin tanggal ada menempel di title/company.
    const alt = DATE_RANGE_RE.exec(line);
    if (alt) {
      start = parseMonthYear(alt[1]!);
      end = isPresent(alt[2]!) ? null : parseMonthYear(alt[2]!);
    }
  }
  // Lokasi = bagian yang bukan tanggal.
  location = rest.find((p) => !DATE_RANGE_RE.test(p) && p.length > 1);
  return { company, title, location, start, end, bullets: [] };
}

function parseEducationHeader(line: string): Education | null {
  const parts = line.split("|").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const [institution, degree, ...rest] = parts;
  if (!institution || !degree) return null;
  const dateMatch = DATE_RANGE_RE.exec(line);
  return {
    institution,
    degree: degree.split(/\s+/)[0],
    field: degree.split(/\s+/).slice(1).join(" ") || undefined,
    start: dateMatch ? parseMonthYear(dateMatch[1]!) : undefined,
    end: dateMatch && !isPresent(dateMatch[2]!) ? parseMonthYear(dateMatch[2]!) : undefined,
  };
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
        warnings: ["JSON tidak dapat diparse."],
      };
    }
    const parsed = parseJsonResume(raw);
    if (parsed) return parsed;
    return {
      masterCv: emptyMasterCv(kind, options.now),
      facts: [],
      parseable: false,
      warnings: ["JSON tidak berisi struktur JSON Resume (butuh `basics` atau `work`)."],
    };
  }

  const sections = splitSections(text);
  const warnings: string[] = [];
  const contact = extractContact(sections._header ?? []);

  const summary = (sections.summary ?? []).join(" ").trim() || undefined;

  const experience: Experience[] = [];
  let currentExp: Experience | null = null;
  for (const line of sections.experience ?? []) {
    if (isBullet(line)) {
      if (currentExp) currentExp.bullets.push(stripBullet(line));
      else warnings.push(`Bullet tanpa header pengalaman: "${line.slice(0, 40)}…"`);
      continue;
    }
    const header = parseExperienceHeader(line);
    if (header) {
      experience.push(header);
      currentExp = header;
    } else if (currentExp) {
      // Kelanjutan deskripsi tanpa bullet.
      currentExp.bullets.push(line.trim());
    }
  }

  const education: Education[] = [];
  for (const line of sections.education ?? []) {
    if (isBullet(line)) continue;
    const edu = parseEducationHeader(line);
    if (edu) education.push(edu);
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

  // Gerbang parseability: tanpa kontak ATAU tanpa pengalaman, hasil tidak layak dipercaya.
  const parseable = Boolean(contact.name) && (experience.length > 0 || education.length > 0);
  if (!contact.name) warnings.push("Nama tidak terdeteksi di header.");
  if (experience.length === 0) warnings.push("Tidak ada pengalaman kerja terdeteksi.");
  if (education.length === 0) warnings.push("Tidak ada pendidikan terdeteksi.");
  if (Object.keys(sections).length <= 2) {
    warnings.push("Hampir tidak ada heading section yang dikenali — dokumen mungkin gambar/ter-scan.");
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

/** Ekstraksi entitas yang disebut dalam teks (untuk verifier anti-fabrikasi). */
export function extractEntities(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(ORG_HINT_RE)) found.add(m[0].trim());
  // Nama produk/teknologi bergaya kapitalisasi berurutan.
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
 * Fakta atomik = unit terkecil yang boleh dipakai ulang CV yang disesuaikan.
 * Tailoring hanya boleh mengubah kata, bukan angka/entitas (FR-TAILOR-3).
 */
export function extractFacts(masterCv: MasterCv, kind: SourceKind): CvFact[] {
  const facts: CvFact[] = [];
  const masterId = "master";

  const push = (factKind: FactKind, text: string, section: string, index: number) => {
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
