/**
 * Domain types. Source of truth: docs/02-tech-spec.md §4.
 * Rule: other packages may import from here; this file does NOT import anything
 * from other packages (keeping `core` dependency-free).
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
  /** null = still ongoing (present) */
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
  /** tools/technologies/names mentioned — used by the anti-fabrication verifier */
  entities: string[];
  /** metrics: "40%", "$2M", "3x" */
  numbers: string[];
  startDate?: string;
  endDate?: string;
  provenance: { section: string; index: number; sourceSpan?: [number, number] };
}

// ---------- Job ----------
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

export type CoverageBucket = "missing" | "weak" | "covered";

export interface CoverageItem {
  term: string;
  bucket: CoverageBucket;
  weight: number;
  evidence?: string;
}

export interface CoverageReport {
  /** 0..1 — fraction of keyword weight covered */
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

// ---------- Role playbook ----------
export interface PlaybookKeyword {
  term: string;
  weight: number;
  kind: "must" | "nice";
}

export interface RolePlaybook {
  roleFamily: string;
  /** Taxonomy reference (e.g. an O*NET SOC code); null when the family is not mapped yet. */
  taxonomyRef: string | null;
  keywords: PlaybookKeyword[];
  /** Number of job descriptions mined for this family; 0 means the list is taxonomy-based. */
  corpusSize: number;
  updatedAt?: string;
}

// ---------- Tailoring ----------
export interface Violation {
  kind: "unknown_entity" | "unknown_number" | "seniority_inflation";
  detail: string;
  rejectedText: string;
  /** true = blocks output; false = warning for manual review (tech spec §7.1) */
  blocking: boolean;
}

export interface TailorResult {
  data: MasterCv;
  /** bulletKey → factId, for traceability (FR-TAILOR-4) */
  factMap: Record<string, string>;
  diffSummary: { added: string[]; removed: string[]; reordered: boolean };
  violations: Violation[];
  fallbackApplied: boolean;
}

// ---------- User settings ----------
export interface SearchDefaults {
  keywords: string[];
  location: string;
  remote: boolean;
}

export interface LlmSettings {
  provider: string;
  model: string;
}

/**
 * Settings of one user. The alert webhook URL is write-only: only the
 * `hasAlertWebhook` flag is exposed, never the URL itself.
 */
export interface UserSettings {
  searchDefaults: SearchDefaults;
  llm: LlmSettings;
  /** True when the user allows CV content to be sent to the LLM provider. */
  llmEnabled: boolean;
  /** Application answers (the "answers.json"), validated by @jh/tracking. */
  answers: Record<string, unknown>;
  /**
   * Hosts whose postings are hidden: paid or gated portals the user never
   * wants to see again. A posting is hidden when any of its links points at
   * one of these hosts (or a subdomain of one).
   */
  blockedDomains: string[];
  hasAlertWebhook: boolean;
  updatedAt: string | null;
}

// ---------- Operations ----------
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
  /** Allow the connector to split 1 query into many requests (FR-JOB-4) */
  fanout?: boolean;
}
