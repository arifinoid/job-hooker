import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import {
  hasJobsFilters,
  patchApplicationFilters,
  patchJobsFilters,
  readApplicationFilters,
  readJobsFilters,
  type ApplicationFilters,
  type JobsFilters,
} from '@/lib/filters'

/** How long the search box waits before it writes to the URL. */
const SEARCH_DEBOUNCE_MS = 400

export interface FilterState<T> {
  /** What the page should search with: always what the URL says. */
  filters: T
  /** Writes the patch to the URL. Text typing uses replace, controls push. */
  update: (patch: Partial<T>, options?: { replace?: boolean }) => void
  /** Value bound to the text input (lags the URL while the user types). */
  searchInput: string
  setSearchInput: (value: string) => void
}

export interface JobsFilterState extends FilterState<JobsFilters> {
  /** True when a search would return something narrower than everything. */
  hasFilters: boolean
  /** Value bound to the location box (lags the URL while the user types). */
  locationInput: string
  setLocationInput: (value: string) => void
}

/**
 * Keeps the text box responsive while the value passed in stays the truth.
 *
 * Typing updates local state immediately, then the caller after the debounce.
 * A change from outside (back button, a shared link, the saved defaults) wins
 * over the box. `pending` is what keeps the two directions apart: it is set
 * only by a keystroke, so a value that came from outside is never written
 * back to where it came from.
 */
function useDebouncedText(
  value: string,
  write: (value: string) => void
): [string, (value: string) => void] {
  const [input, setInput] = useState(value)
  const external = useRef(value)
  const pending = useRef<string | null>(null)
  const debounced = useDebouncedValue(input, SEARCH_DEBOUNCE_MS)

  useEffect(() => {
    if (value === external.current) return
    external.current = value
    pending.current = null
    setInput(value)
  }, [value])

  useEffect(() => {
    if (pending.current === null || pending.current !== debounced) return
    pending.current = null
    external.current = debounced
    write(debounced)
  }, [debounced, write])

  const setInputFromUser = useCallback((next: string) => {
    pending.current = next
    setInput(next)
  }, [])

  return [input, setInputFromUser]
}

export function useJobsFilters(allowedSeniority: readonly string[] = []): JobsFilterState {
  const [params, setParams] = useSearchParams()
  const filters = readJobsFilters(params, allowedSeniority)

  const update = useCallback(
    (patch: Partial<JobsFilters>, options?: { replace?: boolean }) => {
      setParams((current) => patchJobsFilters(current, patch), {
        replace: options?.replace ?? false,
      })
    },
    [setParams]
  )

  const [searchInput, setSearchInput] = useDebouncedText(filters.query, (value) =>
    update({ query: value }, { replace: true })
  )

  // Free text, like the default location in Settings. A closed list here would
  // drop any value the settings form allows, so the two fields would disagree.
  const [locationInput, setLocationInput] = useDebouncedText(filters.location, (value) =>
    update({ location: value }, { replace: true })
  )

  return {
    filters,
    update,
    searchInput,
    setSearchInput,
    locationInput,
    setLocationInput,
    hasFilters: hasJobsFilters(filters),
  }
}

export function useApplicationFilters(
  allowedStatus: readonly string[] = []
): FilterState<ApplicationFilters> {
  const [params, setParams] = useSearchParams()
  const filters = readApplicationFilters(params, allowedStatus)

  const update = useCallback(
    (patch: Partial<ApplicationFilters>, options?: { replace?: boolean }) => {
      setParams((current) => patchApplicationFilters(current, patch), {
        replace: options?.replace ?? false,
      })
    },
    [setParams]
  )

  const [searchInput, setSearchInput] = useDebouncedText(filters.search, (value) =>
    update({ search: value }, { replace: true })
  )

  return { filters, update, searchInput, setSearchInput }
}
