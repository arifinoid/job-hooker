/**
 * The arithmetic of the tailored CV viewer (JH-056).
 *
 * The server sends the CV, the diff and the violations; this module only
 * decides how they are shown. It is React-free on purpose, so
 * `scripts/variant.test.ts` can cover it — the web app has no runner of its own.
 */

export interface DiffLike {
  added: string[]
  removed: string[]
  reordered: boolean
}

/** How much the tailor changed, for the card title and the empty state. */
export function diffCounts(diff: DiffLike): { added: number; removed: number; total: number } {
  return {
    added: diff.added.length,
    removed: diff.removed.length,
    total: diff.added.length + diff.removed.length,
  }
}

/**
 * Whether the diff has anything to show.
 *
 * `reordered` counts: a CV whose bullets moved still changed, even when no
 * bullet was added or removed.
 */
export function hasDiff(diff: DiffLike): boolean {
  return diff.added.length > 0 || diff.removed.length > 0 || diff.reordered
}

/**
 * The violations split by what they mean for the user.
 *
 * A blocking violation means the output was withheld; a warning means the
 * bullet shipped and wants a human read. Mixing the two in one list makes the
 * second look as bad as the first.
 */
export function splitViolations<T extends { blocking: boolean }>(
  violations: readonly T[],
): { blocking: T[]; warnings: T[] } {
  return {
    blocking: violations.filter((violation) => violation.blocking),
    warnings: violations.filter((violation) => !violation.blocking),
  }
}

export interface PeriodLike {
  start?: string
  end?: string | null
}

/**
 * The years of a role, with `to: null` meaning "still there".
 *
 * The caller translates the open end: "Present" is a word, and this module
 * has no locale.
 */
export function period(entry: PeriodLike): { from: string; to: string | null } {
  const from = (entry.start ?? '').trim()
  const to = (entry.end ?? '').trim()
  return { from, to: to === '' ? null : to }
}

/** A one-line size summary of the CV, for the header. */
export function cvStats(cv: {
  experience: { bullets: string[] }[]
  education: unknown[]
  skills: string[]
}): { roles: number; bullets: number; education: number; skills: number } {
  return {
    roles: cv.experience.length,
    bullets: cv.experience.reduce((sum, role) => sum + role.bullets.length, 0),
    education: cv.education.length,
    skills: cv.skills.length,
  }
}
