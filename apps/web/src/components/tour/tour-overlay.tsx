/**
 * The onboarding tour overlay (JH-045).
 *
 * A custom implementation, no tour library: the tour is six steps, and a
 * dependency would cost more than it saves.
 *
 * Two rules shape the overlay:
 *
 * - it never blocks the page. The spotlight and the dimming are drawn with
 *   `pointer-events: none`, so the user can keep clicking around; only the
 *   tooltip card itself takes the pointer. After a skip the overlay is gone
 *   entirely, so nothing is in the way.
 * - a step whose target does not exist still shows up. The card moves to the
 *   center of the screen and the text still explains the step, which is what
 *   a brand new user sees (no tailored CV yet, so no download button).
 */
import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  tourPlacement,
  tourTooltipStyle,
  type TourBox,
  type TourStep,
} from '@/components/tour/tour-steps'
import { useI18n } from '@/i18n/provider'

interface TourOverlayProps {
  step: TourStep
  index: number
  total: number
  /** The highlighted element, or null when the step has no target on screen. */
  target: HTMLElement | null
  onNext: () => void
  onBack: () => void
  onSkip: () => void
}

/** The rectangle of the highlighted element, in screen coordinates. */
function readBox(element: HTMLElement): TourBox {
  const rect = element.getBoundingClientRect()
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height }
}

export function TourOverlay({ step, index, total, target, onNext, onBack, onSkip }: TourOverlayProps) {
  const cardRef = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<TourBox | null>(null)
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  const { t } = useI18n()

  // Follow the target: the page scrolls, the window resizes, and the layout
  // shifts while the tour is open.
  useEffect(() => {
    const measure = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight })
      setBox(target ? readBox(target) : null)
    }
    measure()
    window.addEventListener('scroll', measure, true)
    window.addEventListener('resize', measure)
    const timer = window.setInterval(measure, 400)
    return () => {
      window.removeEventListener('scroll', measure, true)
      window.removeEventListener('resize', measure)
      window.clearInterval(timer)
    }
  }, [target, step])

  // Put the keyboard on the card, so Escape and the arrow keys work right
  // away.
  useEffect(() => {
    cardRef.current?.focus()
  }, [step])

  // Escape always ends the tour, even when the focus wandered off the card.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onSkip()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onSkip])

  const handleKey = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      onNext()
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      onBack()
    }
  }

  const placement = tourPlacement(box, viewport.width, viewport.height)
  const style = tourTooltipStyle(placement, box, viewport.width, viewport.height)
  const isLast = index >= total - 1
  const title = t(step.titleKey)
  const body = t(step.bodyKey)

  return (
    <>
      {/* The spotlight. `pointer-events: none` keeps the page clickable; the
          huge box shadow is what dims everything around the target. */}
      {box && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed z-[90] rounded-lg ring-2 ring-primary ring-offset-2 ring-offset-transparent transition-all duration-200 motion-reduce:transition-none"
          style={{
            top: box.top,
            left: box.left,
            width: box.width,
            height: box.height,
            boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.55)',
          }}
        />
      )}

      <div
        ref={cardRef}
        role="dialog"
        aria-label={t('tour.aria')}
        aria-describedby="tour-step-body"
        tabIndex={-1}
        onKeyDown={handleKey}
        className="pointer-events-auto fixed z-[95] w-[340px] max-w-[calc(100vw-2rem)] rounded-lg border bg-card p-4 text-card-foreground shadow-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{
          top: style.top,
          bottom: style.bottom,
          left: style.left,
          width: style.width,
          transform: style.transform,
        }}
      >
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            {t('tour.step', { current: index + 1, total })}
          </span>
          <button
            type="button"
            onClick={onSkip}
            className="text-xs text-muted-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t('tour.skip')}
          </button>
        </div>
        <h2 className="text-base font-semibold">{title}</h2>
        <p id="tour-step-body" className="mt-1 text-sm text-muted-foreground">
          {body}
        </p>
        <div className="mt-3 flex items-center justify-between gap-2">
          {index > 0 ? (
            <Button variant="ghost" size="sm" onClick={onBack}>
              <ChevronLeft className="mr-1 h-4 w-4" />
              {t('tour.back')}
            </Button>
          ) : (
            <span />
          )}
          <Button size="sm" onClick={onNext}>
            {isLast ? t('tour.finish') : t('tour.next')}
            {!isLast && <ChevronRight className="ml-1 h-4 w-4" />}
          </Button>
        </div>
        <p className="sr-only" aria-live="polite">
          {t('tour.announce', { current: index + 1, total, title })}
        </p>
      </div>
    </>
  )
}
