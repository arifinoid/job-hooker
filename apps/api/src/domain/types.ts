/**
 * Domain layer — pure types and interfaces, zero dependencies.
 * Mirrors @jh/core but API-specific.
 */
import type { ConnectorStatus, MasterCv, Violation } from "@jh/core";

// Job search
/** Keyset position in a relevance-ordered result list. */
export interface JobSearchCursor {
  score: number;
  jobId: string;
}

/** Keyset position in the shortlist, which is ordered by match score. */
export interface ShortlistCursor {
  score: number;
  rank: number;
  title: string;
  jobId: string;
}

export interface SearchJobsInput {
  query: string;
  limit?: number;
  seniority?: string[];
  remote?: boolean;
  location?: string;
  /** Hosts whose postings are hidden (portals that ask for an account). */
  blockedDomains?: string[];
  /** Opaque position returned as nextCursor by the previous page. */
  cursor?: JobSearchCursor;
}

/** Search input for the shortlist, which ranks by match score. */
export interface ShortlistJobsInput extends Omit<SearchJobsInput, "cursor"> {
  /** How many search candidates to score before picking the best ones. */
  candidateLimit?: number;
  cursor?: ShortlistCursor;
}

/** One page of job results plus the cursor for the next one. */
export interface JobSearchPageOutput {
  items: SearchJobsOutput[];
  nextCursor: string | null;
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

// Apply runner (JH-052)
export interface BulkApplyInput {
  /** Explicit posting ids. Wins over `top`. */
  jobIds?: string[];
  /** Take the top N postings of the shortlist (ordered by match score). */
  top?: number;
  query?: string;
  /** Hard cap on how many postings are recorded. */
  limit?: number;
  channel?: string;
}

export interface BulkApplyItemOutput {
  jobId: string;
  applicationId: string | null;
  title: string | null;
  company: string | null;
  jobUrl: string | null;
  status: "created" | "existing" | "failed";
  cvVariantId: string | null;
  matchScore: number | null;
  reason: string | null;
}

export interface BulkApplyOutput {
  requested: number;
  attempted: number;
  dropped: number;
  created: number;
  existing: number;
  failed: number;
  warnings: string[];
  items: BulkApplyItemOutput[];
}

export interface PrepareApplicationInput {
  /** The posting to prepare (creates the application when it is missing). */
  jobId?: string;
  /** The application to prepare. */
  applicationId?: string;
  /** Report what would happen without writing anything. */
  dryRun?: boolean;
}

export interface PrepareApplicationOutput {
  status: "prepared" | "blocked" | "unavailable" | "failed";
  applicationId: string | null;
  jobId: string | null;
  title: string | null;
  company: string | null;
  formUrl: string | null;
  summary: string;
  filled: string[];
  skipped: string[];
  unknown: string[];
  submitControls: string[];
  screenshotPath: string | null;
  /** True when a review screenshot can be fetched. */
  hasScreenshot: boolean;
  stoppedAtReview: true;
  reason: string | null;
}

export interface SubmitApplicationInput {
  /** The posting to send (its application is created when missing). */
  jobId?: string;
  /** The application to send. */
  applicationId?: string;
  /** Explicit consent. Nothing is clicked without it. */
  confirm: boolean;
  /** Fill and report, never click. */
  dryRun?: boolean;
  /** How long to wait for the confirmation page. */
  confirmationTimeoutMs?: number;
}

export interface SubmitApplicationOutput {
  status:
    | "submitted"
    | "unconfirmed"
    | "blocked"
    | "incomplete"
    | "unavailable"
    | "failed"
    | "dry-run";
  applicationId: string | null;
  jobId: string | null;
  title: string | null;
  company: string | null;
  formUrl: string | null;
  submitted: boolean;
  confirmationText: string | null;
  /** True when a confirmation screenshot can be fetched. */
  hasConfirmation: boolean;
  requiredMissing: string[];
  blockers: string[];
  filled: string[];
  uploaded: string[];
  reason: string | null;
  dryRun: boolean;
}

export interface ApplySubmissionOutput {
  applicationId: string;
  submittedAt: string | null;
  submission: Record<string, unknown>;
  hasConfirmation: boolean;
}

export interface ApplyReviewOutput {
  applicationId: string;
  preparedAt: string;
  formUrl: string;
  status: string;
  report: Record<string, unknown>;
  hasScreenshot: boolean;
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

// Matching insights (the feedback loop of JH-053)
export interface MatchingInsightsInput {
  /** Only applications updated at or after this timestamp. */
  since?: string;
  /** How many answered applications a weight proposal needs. */
  minSamples?: number;
  /** How many buckets a dimension reports at most. */
  topBuckets?: number;
}

export interface InsightsBucketOutput {
  key: string;
  applications: number;
  responded: number;
  rejected: number;
  ghosted: number;
  pending: number;
  terminal: number;
  responseRate: number | null;
  avgScore: number | null;
  avgScoreResponded: number | null;
}

export interface InsightsWeightsOutput {
  current: { skill: number; seniority: number; location: number; recency: number };
  proposed: { skill: number; seniority: number; location: number; recency: number } | null;
  /** Always false: the insights never change the scoring weights. */
  applied: false;
  samples: number;
  minSamples: number;
  rationale: string[];
  note: string;
}

export interface MatchingInsightsOutput {
  generatedAt: string;
  since: string | null;
  totals: {
    applications: number;
    responded: number;
    rejected: number;
    ghosted: number;
    pending: number;
    terminal: number;
    callbackRate: number | null;
    avgScore: number | null;
    avgScoreResponded: number | null;
    avgScoreRejected: number | null;
  };
  bySkill: InsightsBucketOutput[];
  bySeniority: InsightsBucketOutput[];
  byLocation: InsightsBucketOutput[];
  byScoreBand: InsightsBucketOutput[];
  byChannel: InsightsBucketOutput[];
  weights: InsightsWeightsOutput;
  notes: string[];
}

// Tailored CV viewer (JH-056)
/**
 * One tailored CV, as it was stored.
 *
 * The render endpoint only ever returned the file; this is what the file was
 * built from, together with the diff and the verifier's verdict, so a person
 * can read what the tailor changed before sending it.
 */
export interface CvVariantOutput {
  id: string;
  jobId: string | null;
  jobTitle: string | null;
  jobCompany: string | null;
  template: string;
  createdAt: string;
  cv: MasterCv;
  /** Bullets added and removed against the master CV. */
  diffSummary: { added: string[]; removed: string[]; reordered: boolean };
  /** What the anti-fabrication verifier rejected or flagged. */
  violations: Violation[];
  /** How many facts back the variant; 0 means it was tailored without one. */
  facts: number;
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
  /** The status of the last run, as the connectors report it. */
  lastStatus: ConnectorStatus;
  lastRunAt: string;
  records: number;
  runs7d: number;
  failures7d: number;
}
// Privacy & retention (JH-048)
export interface RetentionRuleOutput {
  /** The table the rule is about. */
  table: string;
  /** What the data in the table is used for. */
  purpose: string;
  /** How many days the data is kept; null means until the account is deleted. */
  ttlDays: number | null;
  /** Why the TTL is what it is. */
  reason: string;
  /** True when the rows identify a person. */
  personal: boolean;
  /** True when the purge may remove rows on its own. */
  purgeable: boolean;
}

export interface UserDataExportOutput {
  /** When the export was taken. */
  exportedAt: string;
  user: {
    id: string;
    email: string | null;
    locale: string;
    createdAt: string;
  };
  settings: {
    searchDefaults: unknown;
    llm: unknown;
    llmEnabled: boolean;
    answers: unknown;
    updatedAt: string;
  } | null;
  masterCvs: {
    id: string;
    version: number;
    isCurrent: boolean;
    sourceKind: string;
    createdAt: string;
    data: unknown;
  }[];
  facts: {
    id: string;
    masterCvId: string;
    kind: string;
    text: string;
    entities: string[];
    numbers: string[];
    provenance: unknown;
  }[];
  variants: {
    id: string;
    masterCvId: string;
    jobId: string | null;
    template: string;
    createdAt: string;
    data: unknown;
    factMap: unknown;
    diffSummary: unknown;
  }[];
  matches: {
    id: string;
    jobId: string;
    score: number;
    subscores: unknown;
    reasons: unknown;
    model: string | null;
    computedAt: string;
    feedback: string | null;
  }[];
  applications: {
    id: string;
    jobId: string;
    jobTitle: string;
    company: string | null;
    url: string | null;
    status: string;
    appliedAt: string | null;
    channel: string | null;
    answers: unknown;
    notes: string | null;
    updatedAt: string;
  }[];
  outcomes: {
    id: string;
    applicationId: string;
    kind: string;
    at: string;
    raw: unknown;
  }[];
}

export interface DeleteUserDataOutput {
  /** How many rows were removed, per table. */
  tables: Record<string, number>;
  /** True when the account itself was removed. */
  accountDeleted: boolean;
}
