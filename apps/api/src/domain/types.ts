/**
 * Domain layer — pure types and interfaces, zero dependencies.
 * Mirrors @jh/core but API-specific.
 */
import type { MasterCv } from "@jh/core";

// Job search
export interface SearchJobsInput {
  query: string;
  limit?: number;
  seniority?: string[];
  remote?: boolean;
  location?: string;
}

/** Search input for the shortlist, which ranks by match score. */
export interface ShortlistJobsInput extends SearchJobsInput {
  /** How many search candidates to score before picking the best ones. */
  candidateLimit?: number;
}

export interface MatchOutput {
  matchId: string;
  masterCvId: string;
  score: number;
  subscores: {
    skill: number;
    seniority: number;
    location: number;
    recency: number;
  };
  reasons: string[];
  model: string | null;
  computedAt: string;
  feedback: "shortlisted" | "saved" | "dismissed" | "applied" | null;
}

export interface CoverageOutput {
  score: number;
  mustHaveScore: number;
  items: { term: string; bucket: string; weight: number }[];
}

export interface SearchJobsOutput {
  jobId: string;
  title: string;
  company: string | null;
  location: string | null;
  seniority: string | null;
  remote: boolean | null;
  description: string | null;
  rank: number;
  similarity?: number;
  source: string | null;
  url: string | null;
  coverage?: CoverageOutput;
  match?: MatchOutput;
}

// Tailoring
export interface TailorJobInput {
  jobId: string;
  deterministicOnly?: boolean;
  maxBulletsPerRole?: number;
}

export interface BulkTailorInput {
  /** Explicit posting ids. Wins over `top`. */
  jobIds?: string[];
  /** Take the top N postings of the shortlist (ordered by match score). */
  top?: number;
  /** Search query for the shortlist selection. */
  query?: string;
  /** Hard cap on how many postings are tailored. */
  limit?: number;
  deterministicOnly?: boolean;
  maxBulletsPerRole?: number;
  /** Tailor again even when the posting already has a variant. */
  force?: boolean;
}

export interface BulkTailorItemOutput {
  jobId: string;
  title: string;
  company: string | null;
  status: "ok" | "skipped" | "failed";
  variantId: string | null;
  coverageScore: number | null;
  matchScore: number | null;
  violations: number;
  reason: string | null;
}

export interface BulkTailorOutput {
  requested: number;
  attempted: number;
  dropped: number;
  succeeded: number;
  skipped: number;
  failed: number;
  items: BulkTailorItemOutput[];
}

export interface TailorJobOutput {
  job: {
    id: string;
    title: string;
    company: string | null;
    sources: string | null;
  };
  masterCvVersion: number;
  coverage: CoverageOutput;
  match?: MatchOutput;
  violations: { kind: string; detail: string; blocking: boolean }[];
  variantId: string;
  llmUsed: boolean;
  /** Set when the result was not (fully) produced by the LLM, e.g. "http_error". */
  fallbackReason?: string;
}

// Rendering
export interface RenderVariantInput {
  variantId: string;
  format: "pdf" | "docx" | "txt" | "all";
}

export interface RenderVariantOutput {
  format: string;
  path: string;
  size: number;
  violations: string[];
}

// Application tracking
export interface CreateApplicationInput {
  jobId: string;
  variantId?: string;
  channel?: string;
}

export interface ApplicationOutput {
  applicationId: string;
  jobId: string;
  jobTitle: string | null;
  jobCompany: string | null;
  jobUrl: string | null;
  status: string;
  appliedAt: string | null;
  channel: string | null;
  cvVariantId: string | null;
  updatedAt: string;
}

export interface MasterCvSummaryOutput {
  id: string;
  version: number;
  sourceKind: string;
  name: string;
  email: string | null;
  experience: number;
  skills: number;
  facts: number;
}

export interface CvUploadOutput extends MasterCvSummaryOutput {
  warnings: string[];
}

export interface MasterCvDetailOutput extends MasterCvSummaryOutput {
  sourcePath: string | null;
  createdAt: string;
  data: MasterCv;
}

export interface MasterCvVersionOutput {
  id: string;
  version: number;
  isCurrent: boolean;
  sourceKind: string;
  sourcePath: string | null;
  createdAt: string;
  facts: number;
}

export interface RenderFileOutput {
  bytes: Uint8Array;
  filename: string;
  contentType: string;
}

export interface DashboardStatsOutput {
  jobs: number;
  applications: Record<string, number>;
  sources: { total: number; healthy: number; unhealthy: number };
  variants: number;
}

export interface OutcomeInput {
  applicationId: string;
  kind: "applied" | "replied" | "interview" | "offer" | "rejected" | "ghosted";
  raw?: Record<string, unknown>;
}

// Ingest
export interface IngestJobsInput {
  keywords?: string[];
  location?: string;
  limit?: number;
  concurrency?: number;
  dryRun?: boolean;
}

export interface IngestJobsOutput {
  records: number;
  inserted: number;
  updated: number;
  degraded: number;
  sources: { source: string; status: string; records: number; durationMs: number }[];
}

// Health
export interface SourceHealthOutput {
  source: string;
  lastStatus: string;
  lastRunAt: string;
  records: number;
  runs7d: number;
  failures7d: number;
}