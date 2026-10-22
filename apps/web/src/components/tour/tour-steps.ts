/**
 * The onboarding tour, as data (JH-045).
 *
 * The steps live in a plain module with no React import on purpose:
 *
 * - the unit test in `scripts/tour.test.ts` can import it without a DOM, so
 *   the step list, the storage handling, and the tooltip math are checked in
 *   CI (CI runs `bun test scripts/`, it does not run the web app tests);
 * - the same test can walk the web sources and prove that every target of
 *   every step really exists, which is the only way to catch a step that
 *   points at an element nobody renders.
 *
 * A step that points at a missing element must not break the tour: the
 * overlay falls back to a centered card. That happens for a real new user,
 * who has no tailored CV yet and therefore no download button.
 */

export interface TourStep {
  /** Stable id of the step. */
  id: string
  /** The route the step points at. */
  route: string
  /** The `data-tour` value of the element the step highlights. */
  target: string
  /**
   * The element to highlight when the main target is not on the screen.
   *
   * The download buttons only exist after a tailor run, and the tour does not
   * tailor anything. The Tailor button is where they appear, so that is what
   * gets highlighted instead.
   */
  fallbackTarget?: string
  /** The headline of the step. */
  title: string
  /** The explanation of the step. */
  body: string
  /**
   * What the page has to do before the step can point at its element.
   *
   * The Tailor button only exists once there are results, so the search step
   * asks the Jobs page for a sample search. Without it the later steps would
   * have nothing to highlight for a user who never searched yet.
   */
  prepare?: 'show-jobs'
}

/** The event the provider uses to ask a page to prepare itself. */
export const TOUR_PREPARE_EVENT = 'jh-tour:prepare'

/** The query the sample search uses. */
export const TOUR_SAMPLE_QUERY = 'backend'

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'master-cv',
    route: '/cv',
    target: 'cv-master',
    title: 'Start with your Master CV',
    body: 'Upload your CV once. Every tailored version is built from this one file, and nothing is sent anywhere until you apply.',
  },
  {
    id: 'find-jobs',
    route: '/jobs',
    target: 'jobs-search',
    prepare: 'show-jobs',
    title: 'Find the jobs worth your time',
    body: 'Search by keyword, then narrow by seniority, location, or remote. The list is ranked by how well each posting matches your CV. The tour runs a sample search, so you can see it right away.',
  },
  {
    id: 'tailor',
    route: '/jobs',
    target: 'jobs-tailor',
    title: 'Tailor one CV per posting',
    body: 'Tailor CV rewrites your CV for that specific job. It never invents a skill you did not write in your Master CV, and it shows the keyword gaps it could not cover.',
  },
  {
    id: 'download',
    route: '/jobs',
    target: 'jobs-download',
    fallbackTarget: 'jobs-tailor',
    title: 'Download it in the format the portal wants',
    body: 'After a tailor run, the PDF and DOCX buttons appear under the posting. PDF for most portals, DOCX when the portal asks for a Word file.',
  },
  {
    id: 'apply',
    route: '/jobs',
    target: 'jobs-apply',
    title: 'Apply, but you stay in control',
    body: 'Apply records the application and fills the form in for you. It stops before the submit button: you read what was written and you press submit.',
  },
  {
    id: 'track',
    route: '/applications',
    target: 'applications',
    title: 'Track every application',
    body: 'Every application lands in Applications with its status, so you know what you sent and what still needs a follow-up.',
  },
]

/** Where the tour remembers that it already ran. */
export const TOUR_STORAGE_KEY = 'jh-tour-status'

/** How the tour ended. Both values stop the tour from showing up again. */
export type TourStatus = 'completed' | 'skipped'

/** The part of the Storage API the tour needs. */
export interface TourStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** Read the stored tour status. Anything unreadable counts as "never ran". */
export function readTourStatus(storage: TourStorage | null | undefined): TourStatus | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(TOUR_STORAGE_KEY)
    return raw === 'completed' || raw === 'skipped' ? raw : null
  } catch {
    // A browser in private mode can throw on storage access.
    return null
  }
}

/** Remember that the tour ran, so it does not show up again. */
export function writeTourStatus(storage: TourStorage | null | undefined, status: TourStatus): void {
  if (!storage) return
  try {
    storage.setItem(TOUR_STORAGE_KEY, status)
  } catch {
    // Storage is unavailable: the tour will simply show up again next time.
  }
}

/** Forget the stored status, so the tour can run again. */
export function clearTourStatus(storage: TourStorage | null | undefined): void {
  if (!storage) return
  try {
    storage.removeItem(TOUR_STORAGE_KEY)
  } catch {
    // Nothing to do: the status was never stored.
  }
}

/** A tour that never ran (and was not skipped) starts on its own. */
export function shouldAutoStart(storage: TourStorage | null | undefined): boolean {
  return readTourStatus(storage) === null
}

/** The index of the step after the current one, clamped to the last step. */
export function nextStepIndex(index: number, total: number): number {
  if (total <= 0) return 0
  return Math.min(index + 1, total - 1)
}

/** The index of the step before the current one, clamped to the first step. */
export function previousStepIndex(index: number): number {
  return Math.max(index - 1, 0)
}

/** Whether the current step is the last one. */
export function isLastStep(index: number, total: number): boolean {
  return total > 0 && index >= total - 1
}

/** A rectangle on the screen. */
export interface TourBox {
  top: number
  left: number
  width: number
  height: number
}

/** Where the tooltip goes relative to the highlighted element. */
export type TourPlacement = 'bottom' | 'top' | 'center' | 'sheet'

/** The width the tooltip wants on a wide screen. */
export const TOUR_TOOLTIP_WIDTH = 340
/** The height the tooltip needs before it is worth placing next to a target. */
export const TOUR_TOOLTIP_HEIGHT = 190
/** The distance kept between the tooltip and the edge of the screen. */
export const TOUR_VIEWPORT_PADDING = 16
/** Below this width the tooltip becomes a sheet at the bottom of the screen. */
export const TOUR_MOBILE_BREAKPOINT = 640

/** Where the tooltip goes, given the highlighted element and the screen. */
export function tourPlacement(
  target: TourBox | null,
  viewportWidth: number,
  viewportHeight: number,
): TourPlacement {
  if (!target) return 'center'
  if (viewportWidth < TOUR_MOBILE_BREAKPOINT) return 'sheet'
  const below = viewportHeight - (target.top + target.height)
  const above = target.top
  if (below >= TOUR_TOOLTIP_HEIGHT + TOUR_VIEWPORT_PADDING) return 'bottom'
  if (above >= TOUR_TOOLTIP_HEIGHT + TOUR_VIEWPORT_PADDING) return 'top'
  return 'center'
}

/** The inline style that puts the tooltip where it belongs. */
export interface TourTooltipStyle {
  top?: number
  bottom?: number
  left: number
  width: number
  transform?: string
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(Math.max(value, min), max)
}

/** The inline style of the tooltip for a placement. */
export function tourTooltipStyle(
  placement: TourPlacement,
  target: TourBox | null,
  viewportWidth: number,
  viewportHeight: number,
): TourTooltipStyle {
  const width = Math.min(TOUR_TOOLTIP_WIDTH, Math.max(viewportWidth - TOUR_VIEWPORT_PADDING * 2, 200))

  if (placement === 'sheet') {
    return {
      bottom: TOUR_VIEWPORT_PADDING,
      left: TOUR_VIEWPORT_PADDING,
      width: Math.max(viewportWidth - TOUR_VIEWPORT_PADDING * 2, 200),
    }
  }

  // No target, or no room next to the target: the card sits in the middle of
  // the screen.
  if (!target || placement === 'center') {
    return {
      top: viewportHeight / 2,
      left: viewportWidth / 2,
      width,
      transform: 'translate(-50%, -50%)',
    }
  }

  const left = clamp(
    target.left + target.width / 2 - width / 2,
    TOUR_VIEWPORT_PADDING,
    Math.max(viewportWidth - width - TOUR_VIEWPORT_PADDING, TOUR_VIEWPORT_PADDING),
  )

  if (placement === 'top') {
    return { top: target.top - 12, left, width, transform: 'translateY(-100%)' }
  }

  return { top: target.top + target.height + 12, left, width }
}
