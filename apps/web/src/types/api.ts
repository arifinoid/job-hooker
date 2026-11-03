import type { ConnectorStatus } from '@/lib/source-status'

export interface Job {
  jobId: string
  title: string
  company: string | null
  location: string | null
  seniority: string | null
  remote: boolean | null
  description: string | null
  rank: number
  similarity?: number
  source: string | null
  url: string | null
}

export interface SearchJobsParams {
  query: string
  limit?: number
  seniority?: string
  remote?: boolean
  location?: string
  /** Opaque keyset position returned as nextCursor by the previous page. */
  cursor?: string
}

export type MatchFeedback = 'shortlisted' | 'saved' | 'dismissed' | 'applied'

export interface MatchInfo {
  matchId: string
  masterCvId: string
  score: number
  subscores: {
    skill: number
    seniority: number
    location: number
    recency: number
  }
  reasons: string[]
  model: string | null
  computedAt: string
  feedback: MatchFeedback | null
}

export interface ShortlistJob extends Job {
  coverage?: {
    score: number
    mustHaveScore: number
    items: { term: string; bucket: string; weight: number }[]
  }
  match?: MatchInfo
}

export interface TailorRequest {
  jobId: string
  deterministicOnly?: boolean
  maxBulletsPerRole?: number
}

export interface TailorResponse {
  job: {
    id: string
    title: string
    company: string | null
    sources: string | null
  }
  masterCvVersion: number
  coverage: {
    score: number
    mustHaveScore: number
    items: { term: string; bucket: string; weight: number }[]
  }
  match?: MatchInfo
  violations: { kind: string; detail: string; blocking: boolean }[]
  variantId: string
  llmUsed: boolean
  /** Present when the result was not fully produced by the LLM. */
  fallbackReason?: string
}

export interface QueuedJob {
  queued: true
  jobId: string
}

export interface BulkTailorRequest {
  /** Explicit posting ids. Wins over `top`. */
  jobIds?: string[]
  /** Take the top N postings of the shortlist (ordered by match score). */
  top?: number
  query?: string
  /** Hard cap on how many postings are tailored. */
  limit?: number
  deterministicOnly?: boolean
  maxBulletsPerRole?: number
  /** Tailor again even when the posting already has a variant. */
  force?: boolean
}

export interface BulkTailorItem {
  jobId: string
  title: string
  company: string | null
  status: 'ok' | 'skipped' | 'failed'
  variantId: string | null
  coverageScore: number | null
  matchScore: number | null
  violations: number
  reason: string | null
}

export interface BulkTailorResponse {
  requested: number
  attempted: number
  dropped: number
  succeeded: number
  skipped: number
  failed: number
  items: BulkTailorItem[]
}

export interface RenderRequest {
  variantId: string
  format: 'pdf' | 'docx' | 'txt' | 'all'
}

export interface RenderResponse {
  format: string
  path: string
  size: number
  violations: string[]
}

export interface Application {
  applicationId: string
  jobId: string
  jobTitle: string | null
  jobCompany: string | null
  jobUrl: string | null
  status: string
  appliedAt: string | null
  channel: string | null
  cvVariantId: string | null
  updatedAt: string
}

export interface CreateApplicationRequest {
  jobId: string
  variantId?: string
  channel?: 'url' | 'email' | 'manual'
}

export interface OutcomeRequest {
  applicationId: string
  kind: 'applied' | 'replied' | 'interview' | 'offer' | 'rejected' | 'ghosted'
  raw?: Record<string, unknown>
}

export interface IngestResult {
  records: number
  inserted: number
  updated: number
  degraded: number
  sources: { source: string; status: string; records: number; durationMs: number }[]
}

export interface IngestRequest {
  keywords?: string[]
  location?: string
  limit?: number
  concurrency?: number
  dryRun?: boolean
}

export interface MasterCvSummary {
  id: string
  version: number
  sourceKind: string
  name: string
  email: string | null
  experience: number
  skills: number
  facts: number
}

export interface CvUploadResult extends MasterCvSummary {
  warnings: string[]
}

export interface CvContact {
  name: string
  email?: string
  phone?: string
  location?: string
  links: string[]
}

export interface CvExperience {
  company: string
  title: string
  location?: string
  start?: string
  end?: string | null
  bullets: string[]
}

export interface CvEducation {
  institution: string
  degree?: string
  field?: string
  start?: string
  end?: string
}

export interface CvProject {
  name: string
  description: string
  links: string[]
}

export interface CvCertification {
  name: string
  issuer?: string
  date?: string
}

export interface MasterCvData {
  contact: CvContact
  summary?: string
  experience: CvExperience[]
  education: CvEducation[]
  skills: string[]
  projects: CvProject[]
  certifications: CvCertification[]
  meta: { parsedAt: string; parserVersion: string; sourceKind: string }
}

export interface MasterCvDetail extends MasterCvSummary {
  sourcePath: string | null
  createdAt: string
  data: MasterCvData
}

export interface MasterCvVersion {
  id: string
  version: number
  isCurrent: boolean
  sourceKind: string
  sourcePath: string | null
  createdAt: string
  facts: number
}

// Tailored CV viewer (JH-056)
export interface CvVariantViolation {
  kind: string
  detail: string
  rejectedText: string
  /** true = blocks output; false = a warning for manual review. */
  blocking: boolean
}

export interface CvVariantDetail {
  id: string
  jobId: string | null
  jobTitle: string | null
  jobCompany: string | null
  template: string
  createdAt: string
  /** The CV as the tailor stored it, not the master CV it came from. */
  cv: MasterCvData
  diffSummary: { added: string[]; removed: string[]; reordered: boolean }
  violations: CvVariantViolation[]
  /** How many facts back the variant; 0 means it was tailored without one. */
  facts: number
}

export interface CvEditPatch {
  contact?: Partial<Omit<CvContact, 'links'>> & { links?: string[] }
  summary?: string | null
  experience?: CvExperience[]
  education?: CvEducation[]
  skills?: string[]
  projects?: CvProject[]
  certifications?: CvCertification[]
}

export interface SearchDefaults {
  keywords: string[]
  location: string
  remote: boolean
}

export interface LlmSettings {
  provider: string
  model: string
}

export interface UserSettings {
  searchDefaults: SearchDefaults
  llm: LlmSettings
  /** True when the user allows CV content to be sent to the LLM provider. */
  llmEnabled: boolean
  /** Hosts whose postings are hidden (portals that ask for an account). */
  blockedDomains: string[]
  /** True when an alert webhook is stored. The URL itself is never returned. */
  hasAlertWebhook: boolean
  updatedAt: string | null
}

export type AnswerBankScope = 'generic' | 'company'

/** One stored answer to a question an ATS form asks (JH-089). */
export interface AnswerBankEntry {
  id: string
  question: string
  answer: string
  scope: AnswerBankScope
  /** Company the answer was written for; "" for a generic answer. */
  company: string
  useCount: number
  lastUsedAt: string | null
  updatedAt: string
}

export interface UserSettingsPatch {
  searchDefaults?: Partial<SearchDefaults>
  llm?: Partial<LlmSettings>
  llmEnabled?: boolean
  /** Hosts whose postings are hidden. An empty list unblocks everything. */
  blockedDomains?: string[]
  /** A new webhook URL. The stored one is replaced. */
  alertWebhook?: string
  /** Removes the stored webhook. */
  clearAlertWebhook?: boolean
}

export type WorkAuthorization = 'authorized' | 'sponsorship' | 'unknown'
export type RemotePreference = 'remote' | 'hybrid' | 'onsite' | 'any'

export interface ApplicationAnswers {
  workAuthorization: WorkAuthorization
  willingToSponsor: boolean | null
  noticePeriodDays: number | null
  availableFrom: string
  salaryExpectation: string
  salaryCurrency: string
  remotePreference: RemotePreference
  willingToRelocate: boolean | null
  additionalNotes: string
}

export interface DashboardStats {
  jobs: number
  applications: Record<string, number>
  sources: { total: number; healthy: number; unhealthy: number }
  variants: number
}

export interface SourceHealth {
  source: string
  /** The status of the last run: "running", "ok", "degraded", or "failed". */
  lastStatus: ConnectorStatus
  lastRunAt: string
  records: number
  runs7d: number
  failures7d: number
}
// Apply runner (JH-052)
export interface BulkApplyRequest {
  /** Explicit posting ids. Wins over `top`. */
  jobIds?: string[]
  /** Take the top N postings of the shortlist (ordered by match score). */
  top?: number
  query?: string
  /** Hard cap on how many postings are recorded. */
  limit?: number
  channel?: 'url' | 'email' | 'manual'
}

export interface BulkApplyItem {
  jobId: string
  applicationId: string | null
  title: string | null
  company: string | null
  jobUrl: string | null
  status: 'created' | 'existing' | 'failed'
  cvVariantId: string | null
  matchScore: number | null
  reason: string | null
}

export interface BulkApplyResponse {
  requested: number
  attempted: number
  dropped: number
  created: number
  existing: number
  failed: number
  warnings: string[]
  items: BulkApplyItem[]
}

export interface PrepareApplicationRequest {
  jobId?: string
  applicationId?: string
  dryRun?: boolean
}

export interface PrepareApplicationResponse {
  status: 'prepared' | 'blocked' | 'unavailable' | 'failed'
  applicationId: string | null
  jobId: string | null
  title: string | null
  company: string | null
  formUrl: string | null
  summary: string
  filled: string[]
  skipped: string[]
  unknown: string[]
  submitControls: string[]
  screenshotPath: string | null
  hasScreenshot: boolean
  stoppedAtReview: true
  reason: string | null
}

export interface SubmitApplicationRequest {
  applicationId?: string
  jobId?: string
  /** Explicit consent. Nothing is clicked without it. */
  confirm: boolean
  /** Fill and report only. */
  dryRun?: boolean
  confirmationTimeoutMs?: number
}

export interface SubmitApplicationResponse {
  status:
    | 'submitted'
    | 'unconfirmed'
    | 'blocked'
    | 'incomplete'
    | 'unavailable'
    | 'failed'
    | 'dry-run'
  applicationId: string | null
  jobId: string | null
  title: string | null
  company: string | null
  formUrl: string | null
  submitted: boolean
  confirmationText: string | null
  hasConfirmation: boolean
  requiredMissing: string[]
  blockers: string[]
  filled: string[]
  uploaded: string[]
  reason: string | null
  dryRun: boolean
}

export interface ApplyReview {
  applicationId: string
  preparedAt: string
  formUrl: string
  status: string
  report: Record<string, unknown>
  hasScreenshot: boolean
}

export interface RetentionRule {
  table: string
  purpose: string
  /** null means the data is kept until the account is deleted. */
  ttlDays: number | null
  reason: string
  personal: boolean
  purgeable: boolean
}

export interface UserDataExport {
  exportedAt: string
  user: {
    id: string
    email: string | null
    locale: string
    createdAt: string
  }
  settings: {
    searchDefaults: unknown
    llm: unknown
    llmEnabled: boolean
    answers: unknown
    updatedAt: string
  } | null
  masterCvs: unknown[]
  facts: unknown[]
  variants: unknown[]
  matches: unknown[]
  applications: unknown[]
  outcomes: unknown[]
}

export interface DeleteUserDataResult {
  tables: Record<string, number>
  accountDeleted: boolean
}

// Matching insights (JH-058): the callback rate behind the shortlist.
export interface InsightsBucket {
  key: string
  applications: number
  responded: number
  rejected: number
  ghosted: number
  pending: number
  terminal: number
  /** Share of the answered applications that were not a rejection; null when none answered. */
  responseRate: number | null
  avgScore: number | null
  avgScoreResponded: number | null
}

export interface InsightsWeights {
  current: { skill: number; seniority: number; location: number; recency: number }
  proposed: { skill: number; seniority: number; location: number; recency: number } | null
  /** Always false: the insights never change the scoring weights. */
  applied: false
  samples: number
  minSamples: number
  rationale: string[]
  note: string
}

export interface MatchingInsights {
  generatedAt: string
  since: string | null
  totals: {
    applications: number
    responded: number
    rejected: number
    ghosted: number
    pending: number
    terminal: number
    callbackRate: number | null
    avgScore: number | null
    avgScoreResponded: number | null
    avgScoreRejected: number | null
  }
  bySkill: InsightsBucket[]
  bySeniority: InsightsBucket[]
  byLocation: InsightsBucket[]
  byScoreBand: InsightsBucket[]
  byChannel: InsightsBucket[]
  weights: InsightsWeights
  notes: string[]
}
