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
  /** What the page should search with: the URL, or the seeded defaults. */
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
  /** Applies saved defaults without writing them to the URL. */
  seed: (filters: JobsFilters) => void
}

/**
 * Keeps the text box responsive while the value passed in stays the truth.
 *
 * Typing updates local state immediately, then the caller after the debounce.
 * A change from outside (back button, a shared link, the seeded defaults) wins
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
  const urlFilters = readJobsFilters(params, allowedSeniority)
  // The saved defaults seed the first search, so opening the page still does
  // something useful without putting anything in the address bar. The first
  // interaction hands the URL over: from then on it is the only source.
  const [seed, setSeed] = useState<JobsFilters | null>(null)
  const filters = seed ?? urlFilters

  const update = useCallback(
    (patch: Partial<JobsFilters>, options?: { replace?: boolean }) => {
      // The first edit carries the seeded values into the URL, otherwise
      // changing one filter would silently drop the others.
      const next = seed ? { ...seed, ...patch } : patch
      setSeed(null)
      setParams((current) => patchJobsFilters(current, next), {
        replace: options?.replace ?? false,
      })
    },
    [setParams, seed]
  )

  const [searchInput, setSearchInput] = useDebouncedText(filters.query, (value) =>
    update({ query: value }, { replace: true })
  )

  return {
    filters,
    update,
    searchInput,
    setSearchInput,
    hasFilters: hasJobsFilters(filters),
    seed: setSeed,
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
