/**
 * The onboarding tour, as a React provider (JH-045).
 *
 * The provider owns the state (running, current step, the highlighted
 * element) and the persistence in localStorage. The overlay itself only
 * draws what the provider tells it to draw.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { TourOverlay } from '@/components/tour/tour-overlay'
import {
  TOUR_PREPARE_EVENT,
  TOUR_STEPS,
  clearTourStatus,
  isLastStep,
  previousStepIndex,
  shouldAutoStart,
  writeTourStatus,
  type TourStatus,
} from '@/components/tour/tour-steps'

/** How long the provider waits for the target element to show up. */
const TARGET_LOOKUP_TIMEOUT = 4000
/** How often the provider looks for the target element. */
const TARGET_LOOKUP_INTERVAL = 120
/** How long the provider waits before the tour starts on its own. */
const AUTO_START_DELAY = 900
/** How often the provider asks the page to prepare itself. */
const TOUR_PREPARE_REPEAT = 500

interface TourContextValue {
  /** Whether the tour is on screen. */
  running: boolean
  /** The index of the current step. */
  stepIndex: number
  /** How many steps the tour has. */
  stepCount: number
  /** Start the tour from the beginning. */
  start: () => void
  /** End the tour and remember that it ran. */
  stop: (status: TourStatus) => void
  /** Go to the next step, or end the tour on the last one. */
  next: () => void
  /** Go to the previous step. */
  back: () => void
}

const TourContext = createContext<TourContextValue | null>(null)

/** The browser storage, or null when the browser does not have one. */
function browserStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function TourProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const location = useLocation()
  const [running, setRunning] = useState(false)
  const [stepIndex, setStepIndex] = useState(0)
  const [target, setTarget] = useState<HTMLElement | null>(null)
  // The route the tour navigates to only when the step changes, so a user who
  // clicks a link while the tour is open is not dragged back.
  const lastStepRef = useRef(-1)
  // The tour starts on its own once per page load, never again.
  const autoStartedRef = useRef(false)

  const step = running ? TOUR_STEPS[stepIndex] ?? null : null

  const start = useCallback(() => {
    clearTourStatus(browserStorage())
    lastStepRef.current = -1
    setStepIndex(0)
    setRunning(true)
  }, [])

  const stop = useCallback((status: TourStatus) => {
    writeTourStatus(browserStorage(), status)
    setRunning(false)
    setTarget(null)
  }, [])

  const next = useCallback(() => {
    if (isLastStep(stepIndex, TOUR_STEPS.length)) {
      stop('completed')
      return
    }
    setStepIndex((index) => index + 1)
  }, [stepIndex, stop])

  const back = useCallback(() => {
    setStepIndex((index) => previousStepIndex(index))
  }, [])

  // Start on its own for a user who never saw the tour, and start right away
  // when the URL asks for it (?tour=1), which is what the browser smoke uses.
  useEffect(() => {
    if (autoStartedRef.current) return
    const forced = new URLSearchParams(location.search).get('tour') === '1'
    if (!forced && !shouldAutoStart(browserStorage())) {
      autoStartedRef.current = true
      return
    }
    autoStartedRef.current = true
    const timer = window.setTimeout(() => {
      if (forced) {
        // Drop the flag again so a reload does not restart the tour.
        navigate(location.pathname, { replace: true })
      }
      start()
    }, forced ? 0 : AUTO_START_DELAY)
    return () => window.clearTimeout(timer)
  }, [location.pathname, location.search, navigate, start])

  // Walk the user to the page the current step talks about.
  useEffect(() => {
    if (!running || !step) return
    if (lastStepRef.current === stepIndex) return
    lastStepRef.current = stepIndex
    navigate(step.route)
  }, [running, step, stepIndex, navigate])

  // Ask the page of the current step to prepare itself, so the element the
  // step points at is there. The event is repeated, because the page may not
  // be mounted yet when the step starts.
  useEffect(() => {
    if (!running || !step?.prepare) return
    const prepare = () => {
      window.dispatchEvent(
        new CustomEvent(TOUR_PREPARE_EVENT, { detail: step.prepare }),
      )
    }
    prepare()
    const timer = window.setInterval(prepare, TOUR_PREPARE_REPEAT)
    return () => window.clearInterval(timer)
  }, [running, step])

  // Find the element the step highlights. The element may not be there yet
  // (the page is still loading, the user has no tailored CV), so the lookup
  // is retried for a while before the step falls back to a centered card.
  useEffect(() => {
    if (!running || !step) {
      setTarget(null)
      return
    }
    let cancelled = false
    let timer = 0
    const deadline = Date.now() + TARGET_LOOKUP_TIMEOUT

    setTarget(null)
    const find = () => {
      if (cancelled) return
      const targets = [step.target, step.fallbackTarget].filter(Boolean)
      for (const name of targets) {
        const element = document.querySelector<HTMLElement>(`[data-tour="${name}"]`)
        if (!element) continue
        // The target can sit below the fold (a Tailor button in a long job
        // list), so it is brought into view before it is highlighted.
        element.scrollIntoView({ block: 'nearest' })
        setTarget(element)
        return
      }
      if (Date.now() >= deadline) return
      timer = window.setTimeout(find, TARGET_LOOKUP_INTERVAL)
    }
    find()

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [running, step])

  const value = useMemo<TourContextValue>(
    () => ({
      running,
      stepIndex,
      stepCount: TOUR_STEPS.length,
      start,
      stop,
      next,
      back,
    }),
    [running, stepIndex, start, stop, next, back],
  )

  return (
    <TourContext.Provider value={value}>
      {children}
      {step && (
        <TourOverlay
          step={step}
          index={stepIndex}
          total={TOUR_STEPS.length}
          target={target}
          onNext={next}
          onBack={back}
          onSkip={() => stop('skipped')}
        />
      )}
    </TourContext.Provider>
  )
}

/** The tour, for the pages that need to start it. */
export function useTour(): TourContextValue {
  const context = useContext(TourContext)
  if (!context) throw new Error('useTour must be used inside TourProvider')
  return context
}
