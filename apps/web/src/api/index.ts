import axios, { AxiosError } from 'axios'
import type {
  Job,
  SearchJobsParams,
  ShortlistJob,
  TailorRequest,
  TailorResponse,
  RenderRequest,
  RenderResponse,
  Application,
  CreateApplicationRequest,
  OutcomeRequest,
  IngestRequest,
  SourceHealth,
} from '@/types/api'

const api = axios.create({
  baseURL: '/api',
  headers: { 'Content-Type': 'application/json' },
  timeout: 30000,
})

api.interceptors.response.use(
  (response) => response.data,
  (error: AxiosError) => {
    const message = error.response?.data?.error || error.message
    return Promise.reject(new Error(message))
  }
)

export const jobsApi = {
  search: (params: SearchJobsParams) =>
    api.get<{ data: Job[]; count: number }>('/jobs/search', { params }),

  shortlist: (params: SearchJobsParams) =>
    api.get<{ data: ShortlistJob[]; count: number }>('/jobs/shortlist', { params }),

  tailor: (data: TailorRequest) =>
    api.post<TailorResponse>('/tailor', data),

  render: (data: RenderRequest) =>
    api.post<{ data: RenderResponse[] }>('/render', data),
}

export const applicationsApi = {
  list: (params?: { status?: string; limit?: number; offset?: number }) =>
    api.get<{ data: Application[]; count: number }>('/applications', { params }),

  getByJob: (jobId: string) =>
    api.get<{ data: Application }>(`/applications/job/${jobId}`),

  create: (data: CreateApplicationRequest) =>
    api.post<{ data: Application }>('/applications', data),

  followup: (days = 7) =>
    api.get<{ data: Application[]; count: number }>('/applications/followup', { params: { days } }),

  stats: () =>
    api.get<{ data: Record<string, number> }>('/applications/stats'),

  outcome: (applicationId: string, data: Omit<OutcomeRequest, 'applicationId'>) =>
    api.post<{ data: { id: string; kind: string; at: string } }>(`/applications/${applicationId}/outcome`, data),
}

export const ingestApi = {
  run: (data: IngestRequest) =>
    api.post<{ data: { records: number; inserted: number; updated: number; degraded: number; sources: { source: string; status: string; records: number; durationMs: number }[] } }>('/ingest', data),
}

export const sourcesApi = {
  health: () =>
    api.get<{ data: SourceHealth[] }>('/sources/health'),
}

export const healthApi = {
  check: () =>
    api.get<{ ok: boolean; service: string; version: string }>('/health'),
}