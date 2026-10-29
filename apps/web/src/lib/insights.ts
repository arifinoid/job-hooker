/**
 * The arithmetic of the insights page (JH-058).
 *
 * The server already decided what the numbers are; this module only decides
 * how they are shown. It is React-free on purpose: `scripts/insights.test.ts`
 * imports it directly, because the web app has no test runner of its own.
 */

/** The longest a bar may be, as a percentage. */
const FULL = 100

export interface BucketLike {
  key: string
  applications: number
}

/**
 * A rate as a percentage.
 *
 * `null` means nobody has answered yet, which is not the same as 0% — the
 * dash keeps the two apart.
 */
export function percent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  return `${Math.round(value * 100)}%`
}

/** The width of a bar, clamped so a bad value cannot break the layout. */
export function barWidth(value: number | null): number {
  if (value === null || !Number.isFinite(value)) return 0
  return Math.max(0, Math.min(FULL, Math.round(value * FULL)))
}

/** A match score with one decimal; a missing score is a dash, not a zero. */
export function score(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  return value.toFixed(1)
}

/**
 * The biggest buckets first.
 *
 * Ties break by key so the order does not jump between two identical loads,
 * and the input is not sorted in place: React Query hands back the same
 * array on every render.
 */
export function topBuckets<T extends BucketLike>(buckets: readonly T[], limit = 8): T[] {
  return [...buckets]
    .sort((a, b) => b.applications - a.applications || a.key.localeCompare(b.key))
    .slice(0, limit)
}

/**
 * `YYYY-MM-DD` for "the last N days"; `null` means every application.
 *
 * The server compares against `updated_at`, so a date is enough: it is read
 * as midnight UTC and the comparison is inclusive.
 */
export function sinceValue(days: number | null, now: Date = new Date()): string | undefined {
  if (days === null) return undefined
  const start = new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
  return start.toISOString().slice(0, 10)
}

export type WeightKey = 'skill' | 'seniority' | 'location' | 'recency'

const WEIGHT_KEYS: WeightKey[] = ['skill', 'seniority', 'location', 'recency']

export interface WeightChange {
  key: WeightKey
  from: number
  to: number
  /** Rounded to three decimals, so 0.55 - 0.5 reads as 0.05 and not 0.050000000000000044. */
  delta: number
}

/**
 * The difference between the weights in use and the proposal.
 *
 * An empty list means the server had too few answered applications to
 * propose anything, which the page shows as "not enough data".
 */
export function weightChanges(
  current: Record<WeightKey, number>,
  proposed: Record<WeightKey, number> | null,
): WeightChange[] {
  if (proposed === null) return []
  return WEIGHT_KEYS.map((key) => ({
    key,
    from: current[key],
    to: proposed[key],
    delta: Math.round((proposed[key] - current[key]) * 1000) / 1000,
  }))
}

/**
 * A weight change with its sign, so a shrinking weight reads as a change.
 *
 * Two decimals match the weights themselves; a zero change has no sign at
 * all, because `+0.00` would look like a movement.
 */
export function deltaText(delta: number): string {
  if (delta === 0) return '0.00'
  const sign = delta > 0 ? '+' : '-'
  return `${sign}${Math.abs(delta).toFixed(2)}`
}

/** How many more answered applications a weight proposal still needs. */
export function samplesShort(weights: { samples: number; minSamples: number }): number {
  return Math.max(0, weights.minSamples - weights.samples)
}
