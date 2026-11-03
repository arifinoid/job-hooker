import axios, { AxiosError, type AxiosRequestConfig } from 'axios'
import type {
  Job,
  SearchJobsParams,
  ShortlistJob,
  TailorRequest,
  TailorResponse,
  BulkTailorRequest,
  BulkTailorResponse,
  RenderRequest,
  RenderResponse,
  Application,
  CreateApplicationRequest,
  BulkApplyRequest,
  BulkApplyResponse,
  PrepareApplicationRequest,
  PrepareApplicationResponse,
  ApplyReview,
  SubmitApplicationRequest,
  SubmitApplicationResponse,
  OutcomeRequest,
  IngestRequest,
  IngestResult,
  QueuedJob,
  SourceHealth,
  DashboardStats,
  MatchingInsights,
  MasterCvSummary,
  CvUploadResult,
  MasterCvDetail,
  CvVariantDetail,
  MasterCvVersion,
  CvEditPatch,
  MatchFeedback,
  MatchInfo,
  UserSettings,
  UserSettingsPatch,
  ApplicationAnswers,
  AnswerBankEntry,
  AnswerBankScope,
  RetentionRule,
  UserDataExport,
  DeleteUserDataResult,
} from '@/types/api'

/**
 * An API failure. `code` is the stable server code (JH-046 fase 2), so a
 * screen can translate the message itself instead of showing server English.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly status?: number
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

const instance = axios.create({
  baseURL: '/api',
  headers: { 'Content-Type': 'application/json' },
  timeout: 30000,
  // The session cookie is HttpOnly; the browser attaches it automatically.
  withCredentials: true,
})

instance.interceptors.response.use(
  (response) => response.data,
  (error: AxiosError) => {
    const data = error.response?.data as { code?: string; error?: string } | undefined
    return Promise.reject(
      new ApiError(data?.error || error.message, data?.code, error.response?.status)
    )
  }
)

type ApiClient = {
  get<T>(url: string, config?: AxiosRequestConfig): Promise<T>
  post<T>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<T>
  put<T>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<T>
  delete<T>(url: string, config?: AxiosRequestConfig): Promise<T>
}

const api = instance as unknown as ApiClient

export const jobsApi = {
  // Cursor pagination: pass the nextCursor of the previous page back as cursor.
  search: (params: SearchJobsParams) =>
    api.get<{ data: Job[]; count: number; nextCursor: string | null }>('/jobs/search', { params }),

  shortlist: (params: SearchJobsParams) =>
    api.get<{ data: ShortlistJob[]; count: number; nextCursor: string | null }>('/jobs/shortlist', {
      params,
    }),

  // Tailoring calls the LLM, which can take over a minute; the default 30s
  // axios timeout would abort the request while the server is still working.
  tailor: (data: TailorRequest) =>
    api.post<{ data: TailorResponse | QueuedJob }>('/tailor', data, { timeout: 180_000 }),

  // A bulk run tailors many postings, so it needs a longer timeout than one.
  tailorBulk: (data: BulkTailorRequest) =>
    api.post<{ data: BulkTailorResponse }>('/tailor/bulk', data, { timeout: 600_000 }),

  feedback: (jobId: string, kind: Extract<MatchFeedback, 'saved' | 'dismissed'>) =>
    api.post<{ data: MatchInfo }>(`/jobs/${jobId}/feedback`, { kind }),

  render: (data: RenderRequest) =>
    api.post<{ data: RenderResponse[] }>('/render', data),

  downloadVariant: async (variantId: string, format: 'pdf' | 'docx' | 'txt') => {
    const res = await fetch(`/api/variants/${variantId}/render/${format}`)
    if (!res.ok) {
      const payload = (await res.json().catch(() => ({}))) as {
        code?: string
        error?: string
      }
      throw new ApiError(
        payload.error || `Render failed (HTTP ${res.status})`,
        payload.code,
        res.status
      )
    }
    const disposition = res.headers.get('content-disposition') ?? ''
    const match = disposition.match(/filename="?([^"]+)"?/)
    return {
      blob: await res.blob(),
      filename: match?.[1] || `cv-${variantId.slice(0, 8)}.${format}`,
    }
  },
}

export const applicationsApi = {
  // Cursor pagination: pass the nextCursor of the previous page back as cursor.
  list: (params?: { status?: string; search?: string; limit?: number; cursor?: string }) =>
    api.get<{ data: Application[]; count: number; nextCursor: string | null }>('/applications', {
      params,
    }),

  getByJob: (jobId: string) =>
    api.get<{ data: Application }>(`/applications/job/${jobId}`),

  // Answers for one application: the global defaults with this application's
  // own answers on top. Saving only touches this application.
  answers: (applicationId: string) =>
    api.get<{ data: { answers: ApplicationAnswers; overridden: boolean } }>(
      `/applications/${applicationId}/answers`
    ),

  saveAnswers: (applicationId: string, answers: Partial<ApplicationAnswers>) =>
    api.put<{ data: { answers: ApplicationAnswers; overridden: boolean } }>(
      `/applications/${applicationId}/answers`,
      answers
    ),

  create: (data: CreateApplicationRequest) =>
    api.post<{ data: Application }>('/applications', data),

  followup: (days = 7) =>
    api.get<{ data: Application[]; count: number }>('/applications/followup', { params: { days } }),

  stats: () =>
    api.get<{ data: Record<string, number> }>('/applications/stats'),

  outcome: (applicationId: string, data: Omit<OutcomeRequest, 'applicationId'>) =>
    api.post<{ data: { id: string; kind: string; at: string } }>(
      `/applications/${applicationId}/outcome`,
      data
    ),
}

export const applyApi = {
  // Record many applications at once. Nothing is filled and nothing is
  // submitted by this call.
  bulk: (data: BulkApplyRequest) =>
    api.post<{ data: BulkApplyResponse }>('/apply/bulk', data, { timeout: 120_000 }),

  // Fill the ATS form and stop at the review page.
  prepare: (data: PrepareApplicationRequest) =>
    api.post<{ data: PrepareApplicationResponse }>('/apply/prepare', data, { timeout: 120_000 }),

  // Send one application. The server refuses without confirm: true.
  submit: (data: SubmitApplicationRequest) =>
    api.post<{ data: SubmitApplicationResponse }>('/apply/submit', data, { timeout: 180_000 }),

  review: (applicationId: string) =>
    api.get<{ data: ApplyReview }>(`/apply/review/${applicationId}`),

  screenshotUrl: (applicationId: string) => `/api/apply/screenshot/${applicationId}`,
}

export const ingestApi = {
  // An ingest walks every source and takes minutes, so the default 30s
  // axios timeout would abort it while the server is still working.
  run: (data: IngestRequest) =>
    api.post<{ data: IngestResult | QueuedJob }>('/ingest', data, { timeout: 600_000 }),
}

export const cvApi = {
  current: () => api.get<{ data: MasterCvSummary | null }>('/cv'),
  detail: () => api.get<{ data: MasterCvDetail | null }>('/cv/current'),
  versions: () => api.get<{ data: MasterCvVersion[] }>('/cv/versions'),
  update: (patch: CvEditPatch) =>
    api.put<{ data: MasterCvDetail }>('/cv/current', patch),
  activate: (id: string) =>
    api.post<{ data: { id: string; version: number } }>(`/cv/${id}/activate`),
  upload: async (file: File): Promise<{ data: CvUploadResult }> => {
    const form = new FormData()
    form.append('file', file)
    const res = await fetch('/api/cv', { method: 'POST', body: form })
    const payload = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw new Error(
        (payload as { error?: string }).error || `Upload failed (HTTP ${res.status})`
      )
    }
    return payload as { data: CvUploadResult }
  },
}

export const variantsApi = {
  // The stored CV, its diff and its violations. The render endpoint only
  // ever returned the file, so this is the only way to read what changed.
  get: (variantId: string) =>
    api.get<{ data: CvVariantDetail }>(`/variants/${variantId}`),
}

export const statsApi = {
  dashboard: () =>
    api.get<{ data: DashboardStats }>('/stats'),
}

export const insightsApi = {
  // What the applications say about the matching. `since` is an ISO date;
  // without it the server counts every application it has.
  get: (params: { since?: string } = {}) =>
    api.get<{ data: MatchingInsights }>('/matching/insights', { params }),
}

export const sourcesApi = {
  health: () =>
    api.get<{ data: SourceHealth[] }>('/sources/health'),
}

export const healthApi = {
  check: () =>
    api.get<{ ok: boolean; service: string; version: string }>('/health'),
}

export const settingsApi = {
  get: () => api.get<{ data: UserSettings }>('/settings'),
  save: (patch: UserSettingsPatch) =>
    api.put<{ data: UserSettings }>('/settings', patch),
}

export const answersApi = {
  get: () => api.get<{ data: ApplicationAnswers }>('/answers'),
  save: (answers: ApplicationAnswers) =>
    api.put<{ data: ApplicationAnswers }>('/answers', answers),
}

export const answerBankApi = {
  list: () => api.get<{ data: AnswerBankEntry[] }>('/answer-bank'),
  save: (input: {
    question: string
    answer: string
    scope?: AnswerBankScope
    company?: string
  }) => api.post<{ data: AnswerBankEntry }>('/answer-bank', input),
  remove: (id: string) => api.delete<{ data: { deleted: boolean } }>(`/answer-bank/${id}`),
}

export const sessionApi = {
  status: () => api.get<{ data: { authenticated: boolean } }>('/session'),
  login: (token: string) =>
    api.post<{ data: { authenticated: boolean } }>('/session', { token }),
  logout: () => api.delete<{ data: { authenticated: boolean } }>('/session'),
}

export const privacyApi = {
  // The retention policy: how long every table is kept, and why.
  policy: () => api.get<{ data: RetentionRule[] }>('/privacy/policy'),

  // Everything the database holds about the current user.
  export: () => api.get<{ data: UserDataExport }>('/privacy/export'),

  // Remove the personal data. The account stays.
  deleteData: () => api.delete<{ data: DeleteUserDataResult }>('/privacy/data'),

  // Remove the personal data and the account itself.
  deleteAccount: () => api.delete<{ data: DeleteUserDataResult }>('/privacy/account'),
}
