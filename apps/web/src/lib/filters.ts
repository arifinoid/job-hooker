/**
 * Search and filter state as URL query params (JH-0xx follow-up).
 *
 * The pages used to keep this in component state, so a refresh dropped the
 * filters. The URL is now the source of truth: it survives a refresh, a shared
 * link, and the browser's back button.
 *
 * Kept free of React and of the router on purpose: `scripts/filters.test.ts`
 * imports it directly, which is how CI covers it (the web app has no DOM test
 * environment).
 */

/** URL keys. Short on purpose: they end up in the address bar. */
export const JOB_PARAMS = {
  query: 'q',
  seniority: 'seniority',
  remote: 'remote',
  location: 'location',
} as const

export const APPLICATION_PARAMS = {
  status: 'status',
  search: 'q',
} as const

export interface JobsFilters {
  query: string
  seniority: string
  remote: boolean
  location: string
}

export interface ApplicationFilters {
  status: string
  search: string
}

function read(params: URLSearchParams, key: string): string {
  return params.get(key)?.trim() ?? ''
}

/** Parses the jobs filters. Unknown values are dropped, not passed through. */
export function readJobsFilters(
  params: URLSearchParams,
  allowedSeniority: readonly string[] = []
): JobsFilters {
  const seniority = read(params, JOB_PARAMS.seniority)
  return {
    query: read(params, JOB_PARAMS.query),
    seniority: allowedSeniority.length === 0 || allowedSeniority.includes(seniority) ? seniority : '',
    remote: params.get(JOB_PARAMS.remote) === '1',
    location: read(params, JOB_PARAMS.location),
  }
}

/** True when a search would return something narrower than everything. */
export function hasJobsFilters(filters: JobsFilters): boolean {
  return Boolean(filters.query || filters.seniority || filters.remote || filters.location)
}

/** Returns a copy with the patch applied; empty values are removed. */
export function patchJobsFilters(
  params: URLSearchParams,
  patch: Partial<JobsFilters>
): URLSearchParams {
  const next = new URLSearchParams(params)
  for (const [field, key] of Object.entries(JOB_PARAMS) as [keyof JobsFilters, string][]) {
    if (!(field in patch)) continue
    const value = patch[field]
    if (field === 'remote') {
      if (value) next.set(key, '1')
      else next.delete(key)
      continue
    }
    const text = typeof value === 'string' ? value.trim() : ''
    if (text) next.set(key, text)
    else next.delete(key)
  }
  return next
}

/** Parses the applications filters, ignoring a status the UI does not know. */
export function readApplicationFilters(
  params: URLSearchParams,
  allowedStatus: readonly string[] = []
): ApplicationFilters {
  const status = read(params, APPLICATION_PARAMS.status)
  return {
    status: allowedStatus.length === 0 || allowedStatus.includes(status) ? status : '',
    search: read(params, APPLICATION_PARAMS.search),
  }
}

/** Returns a copy with the patch applied; empty values are removed. */
export function patchApplicationFilters(
  params: URLSearchParams,
  patch: Partial<ApplicationFilters>
): URLSearchParams {
  const next = new URLSearchParams(params)
  for (const [field, key] of Object.entries(APPLICATION_PARAMS) as [
    keyof ApplicationFilters,
    string,
  ][]) {
    if (!(field in patch)) continue
    const text = (patch[field] ?? '').trim()
    if (text) next.set(key, text)
    else next.delete(key)
  }
  return next
}
