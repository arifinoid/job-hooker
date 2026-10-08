/**
 * Domain types. Sumber kebenaran: docs/02-tech-spec.md §4.
 * Aturan: package lain boleh mengimpor dari sini; file ini TIDAK mengimpor apa pun
 * dari package lain (menjaga `core` bebas dependensi).
 */

// ---------- CV ----------
export interface Contact {
  name: string;
  email?: string;
  phone?: string;
  location?: string;
  links: string[];
}

export interface Experience {
  company: string;
  title: string;
  location?: string;
  start?: string;
  /** null = masih berjalan (present) */
  end?: string | null;
  bullets: string[];
}

export interface Education {
  institution: string;
  degree?: string;
  field?: string;
  start?: string;
  end?: string;
}

export interface Project {
  name: string;
  description: string;
  links: string[];
}

export interface Certification {
  name: string;
  issuer?: string;
  date?: string;
}

export interface MasterCv {
  contact: Contact;
  summary?: string;
  experience: Experience[];
  education: Education[];
  skills: string[];
  projects: Project[];
  certifications: Certification[];
  meta: {
    parsedAt: string;
    parserVersion: string;
    sourceKind: "pdf" | "docx" | "json_resume";
  };
}

export type FactKind = "role" | "bullet" | "skill" | "edu" | "cert";

export interface CvFact {
  id: string;
  masterCvId: string;
  kind: FactKind;
  text: string;
  /** tool/teknologi/nama yang disebut — dipakai verifier anti-fabrikasi */
  entities: string[];
  /** metrik: "40%", "$2M", "3x" */
  numbers: string[];
  startDate?: string;
  endDate?: string;
  provenance: { section: string; index: number; sourceSpan?: [number, number] };
}

// ---------- Lowongan ----------
export type Seniority = "junior" | "mid" | "senior" | "lead" | "principal";
export type SourceKind = "ats" | "aggregator" | "html";

export interface RawJob {
  source: string;
  sourceJobId: string;
  url: string;
  title: string;
  company?: string;
  location?: string;
  remote?: boolean;
  seniority?: Seniority;
  description?: string;
  postedAt?: string;
  salary?: { min?: number; max?: number; currency?: string };
  raw?: unknown;
}

export interface NormalizedJob extends RawJob {
  titleNorm: string;
  companyNorm: string;
  locationNorm: string;
  descriptionHash: string;
  dedupeKey: string;
}

// ---------- Keyword & ATS ----------
export interface Keyword {
  term: string;
  termNorm: string;
  weight: number;
  kind: "must" | "nice";
}

export type CoverageBucket = "kurang" | "lemah" | "cukup";

export interface CoverageItem {
  term: string;
  bucket: CoverageBucket;
  weight: number;
  evidence?: string;
}

export interface CoverageReport {
  /** 0..1 — fraksi bobot keyword yang tercakup */
  score: number;
  items: CoverageItem[];
  mustHaveScore: number;
}

export interface LintFinding {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  locator?: { section: string; index?: number };
}

// ---------- Tailoring ----------
export interface Violation {
  kind: "unknown_entity" | "unknown_number" | "seniority_inflation";
  detail: string;
  rejectedText: string;
  /** true = memblokir output; false = peringatan untuk review manual (tech spec §7.1) */
  blocking: boolean;
}

export interface TailorResult {
  data: MasterCv;
  /** bulletKey → factId, untuk traceability FR-TAILOR-4 */
  factMap: Record<string, string>;
  diffSummary: { added: string[]; removed: string[]; reordered: boolean };
  violations: Violation[];
  fallbackApplied: boolean;
}

// ---------- Operasional ----------
export type ConnectorStatus = "running" | "ok" | "degraded" | "failed";

export interface ConnectorRunSummary {
  source: string;
  status: ConnectorStatus;
  records: number;
  inserted: number;
  updated: number;
  durationMs: number;
  error?: string;
}

// ---------- Query ----------
export interface JobQuery {
  keywords?: string[];
  location?: string;
  remote?: boolean;
  limit?: number;
  /** izinkan connector memecah 1 query jadi banyak request (FR-JOB-4) */
  fanout?: boolean;
}
