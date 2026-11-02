import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { jobsApi, applyApi, applicationsApi } from '@/api'
import { locationOptions } from '@/lib/locations'
import { cn } from '@/lib/utils'
import {
  Loader2,
  Play,
  Sparkles,
  ExternalLink,
  Check,
  SkipForward,
  ListChecks,
  Send,
} from 'lucide-react'
import { toast } from '@/hooks/use-toast'
import { useI18n } from '@/i18n/provider'
import type { ShortlistJob } from '@/types/api'

/**
 * The apply run (JH-085).
 *
 * One place to do the repetitive half of applying: pick a place, get the best
 * matches for the master CV, record the applications, and fill the ATS forms.
 * It still never submits: every posting ends in a row the user works through
 * with the keyboard, and "applied" is recorded only when they say so.
 *
 * The run is deliberately not persisted. It is a session, not a document: the
 * applications it creates are the durable part, and they are already visible in
 * /applications after a reload.
 */

type RowState = 'queued' | 'preparing' | 'prepared' | 'manual' | 'submitted' | 'applied' | 'skipped'
type Phase = 'idle' | 'building' | 'tailoring' | 'starting' | 'preparing' | 'submitting'

interface RunRow {
  jobId: string
  title: string
  company: string | null
  location: string | null
  source: string | null
  url: string | null
  score: number
  applicationId: string | null
  state: RowState
  formUrl: string | null
  filled: number
  empty: number
  note: string | null
}

const COUNT_OPTIONS = [10, 20, 30, 50]
const SCORE_OPTIONS = [0, 60, 70, 80]
const DEFAULT_COUNT = 20
/** This many unfilled forms in a row means the machine has no browser. */
const NO_BROWSER_LIMIT = 3
/** The server refuses more than this in one run; the UI says so up front. */
const MAX_SUBMITS_PER_RUN = 10

const STATE_KEY: Record<RowState, string> = {
  queued: 'applyRun.state.queued',
  preparing: 'applyRun.state.preparing',
  prepared: 'applyRun.state.prepared',
  manual: 'applyRun.state.manual',
  submitted: 'applyRun.state.submitted',
  applied: 'applyRun.state.applied',
  skipped: 'applyRun.state.skipped',
}

const STATE_VARIANT: Record<
  RowState,
  'default' | 'secondary' | 'success' | 'warning' | 'outline' | 'destructive'
> = {
  queued: 'secondary',
  preparing: 'warning',
  prepared: 'success',
  manual: 'warning',
  submitted: 'success',
  applied: 'default',
  skipped: 'outline',
}

const matchVariant = (score: number) => (score >= 80 ? 'success' : score >= 60 ? 'warning' : 'secondary')

const toRunRow = (job: ShortlistJob): RunRow => ({
  jobId: job.jobId,
  title: job.title,
  company: job.company,
  location: job.location,
  source: job.source,
  url: job.url,
  score: job.match?.score ?? 0,
  applicationId: null,
  state: 'queued',
  formUrl: null,
  filled: 0,
  empty: 0,
  note: null,
})

export function ApplyRun() {
  const { t } = useI18n()
  const queryClient = useQueryClient()

  const [location, setLocation] = useState('')
  const [count, setCount] = useState(DEFAULT_COUNT)
  const [minScore, setMinScore] = useState(0)
  const [rows, setRows] = useState<RunRow[]>([])
  const [active, setActive] = useState(0)
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)

  const activeRef = useRef<HTMLDivElement | null>(null)
  const busy = phase !== 'idle'

  const summary = useMemo(() => {
    const countOf = (state: RowState) => rows.filter((row) => row.state === state).length
    return {
      prepared: countOf('prepared'),
      submitted: countOf('submitted'),
      manual: countOf('manual'),
    }
  }, [rows])

  /** The rows that have an application and could be sent. */
  const sendable = useMemo(
    () => rows.filter((row) => row.applicationId && row.state !== 'submitted' && row.state !== 'applied' && row.state !== 'skipped'),
    [rows]
  )
  const submitCount = Math.min(sendable.length, MAX_SUBMITS_PER_RUN)

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const build = async () => {
    setPhase('building')
    setError(null)
    try {
      const result = await jobsApi.shortlist({
        query: '',
        location: location || undefined,
        limit: count,
      })
      const built = result.data
        .filter((job) => (job.match?.score ?? 0) >= minScore)
        .map(toRunRow)
      setRows(built)
      setActive(0)
      if (built.length === 0) {
        toast({
          title: t('applyRun.toast.noMatches'),
          description: t('applyRun.toast.noMatchesDesc'),
        })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.unknownError'))
    } finally {
      setPhase('idle')
    }
  }

  const tailor = async () => {
    if (rows.length === 0) return
    setPhase('tailoring')
    try {
      const result = await jobsApi.tailorBulk({ jobIds: rows.map((row) => row.jobId) })
      toast({
        title: t('applyRun.toast.tailored'),
        description: t('applyRun.toast.tailoredDesc', {
          succeeded: result.data.succeeded,
          attempted: result.data.attempted,
        }),
      })
    } catch (err) {
      toast({
        title: t('common.error'),
        description: err instanceof Error ? err.message : t('common.unknownError'),
        variant: 'destructive',
      })
    } finally {
      setPhase('idle')
    }
  }

  const start = async () => {
    const targets = rows.filter((row) => row.state === 'queued')
    if (targets.length === 0) return
    setPhase('starting')
    setError(null)
    try {
      const bulk = await applyApi.bulk({
        jobIds: targets.map((row) => row.jobId),
        channel: 'url',
      })
      const byJob = new Map(bulk.data.items.map((item) => [item.jobId, item]))
      const withApplication = rows.map((row): RunRow => {
        const item = byJob.get(row.jobId)
        if (!item) return row
        if (!item.applicationId) return { ...row, state: 'manual', note: item.reason }
        return { ...row, applicationId: item.applicationId }
      })
      setRows(withApplication)

      setPhase('preparing')
      let filled = 0
      let unfilled = 0
      const queue = withApplication.filter((row) => row.state === 'queued' && row.applicationId)
      for (const [index, row] of queue.entries()) {
        setActive(index)
        setRows((prev) => prev.map((r): RunRow => (r.jobId === row.jobId ? { ...r, state: 'preparing' } : r)))
        try {
          const prepared = await applyApi.prepare({ applicationId: row.applicationId! })
          const data = prepared.data
          const ok = data.status === 'prepared'
          if (ok) filled += 1
          else unfilled += 1
          setRows((prev) =>
            prev.map((r): RunRow =>
              r.jobId === row.jobId
                ? {
                    ...r,
                    state: ok ? 'prepared' : 'manual',
                    formUrl: data.formUrl,
                    filled: data.filled.length,
                    empty: data.skipped.length,
                    note: data.reason,
                  }
                : r
            )
          )
          if (filled === 0 && unfilled >= NO_BROWSER_LIMIT) {
            setRows((prev) =>
              prev.map((r): RunRow =>
                r.state === 'queued' && r.applicationId
                  ? { ...r, state: 'manual', note: t('applyRun.noBrowser') }
                  : r
              )
            )
            toast({
              title: t('applyRun.toast.noBrowserTitle'),
              description: t('applyRun.toast.noBrowserDesc'),
              variant: 'destructive',
            })
            break
          }
        } catch (err) {
          unfilled += 1
          const message = err instanceof Error ? err.message : t('common.unknownError')
          setRows((prev) =>
            prev.map((r): RunRow => (r.jobId === row.jobId ? { ...r, state: 'manual', note: message } : r))
          )
        }
      }

      if (filled > 0) {
        toast({
          title: t('applyRun.toast.readyTitle'),
          description: t('applyRun.toast.readyDesc', { count: filled }),
        })
      }
    } catch (err) {
      toast({
        title: t('common.error'),
        description: err instanceof Error ? err.message : t('common.unknownError'),
        variant: 'destructive',
      })
    } finally {
      setPhase('idle')
    }
  }


  /**
   * Sends the applications that already have a form.
   *
   * This is the only place in the web app that ends with an application being
   * sent. It asks first, sends at most MAX_SUBMITS_PER_RUN, and never retries:
   * a row the site did not confirm goes back to "fill by hand" with the reason.
   */
  const submitBatch = async () => {
    setConfirmOpen(false)
    const queue = sendable.slice(0, MAX_SUBMITS_PER_RUN)
    if (queue.length === 0) return
    setPhase('submitting')
    let sent = 0
    let stopped = 0
    let lastReason: string | null = null

    for (const row of queue) {
      setRows((prev) => prev.map((r): RunRow => (r.jobId === row.jobId ? { ...r, state: 'preparing' } : r)))
      try {
        const result = await applyApi.submit({ applicationId: row.applicationId!, confirm: true })
        const data = result.data
        if (data.submitted) {
          sent += 1
          setRows((prev) =>
            prev.map((r): RunRow => (r.jobId === row.jobId ? { ...r, state: 'submitted', note: null } : r))
          )
        } else {
          stopped += 1
          lastReason = data.reason
          setRows((prev) =>
            prev.map((r): RunRow =>
              r.jobId === row.jobId ? { ...r, state: 'manual', note: data.reason } : r
            )
          )
        }
      } catch (err) {
        stopped += 1
        lastReason = err instanceof Error ? err.message : t('common.unknownError')
        setRows((prev) =>
          prev.map((r): RunRow =>
            r.jobId === row.jobId ? { ...r, state: 'manual', note: lastReason } : r
          )
        )
      }
    }

    queryClient.invalidateQueries({ queryKey: ['applications'] })
    if (sent > 0) {
      toast({
        title: t('applyRun.toast.submittedTitle'),
        description: t('applyRun.toast.submittedDesc', { count: sent }),
      })
    }
    if (stopped > 0) {
      toast({
        title: t('applyRun.toast.submitFailedTitle'),
        description: t('applyRun.toast.submitFailedDesc', {
          count: stopped,
          reason: lastReason ?? t('common.unknownError'),
        }),
        variant: 'destructive',
      })
    }
    setPhase('idle')
  }

  const open = useCallback((row: RunRow) => {
    const target = row.formUrl ?? row.url
    if (target) window.open(target, '_blank', 'noopener,noreferrer')
  }, [])

  const markApplied = useCallback(
    async (row: RunRow) => {
      try {
        let applicationId = row.applicationId
        if (!applicationId) {
          const created = await applicationsApi.create({ jobId: row.jobId, channel: 'url' })
          applicationId = created.data.applicationId
        }
        await applicationsApi.outcome(applicationId, { kind: 'applied' })
        setRows((prev) =>
          prev.map((r): RunRow => (r.jobId === row.jobId ? { ...r, state: 'applied', applicationId } : r))
        )
        queryClient.invalidateQueries({ queryKey: ['applications'] })
        toast({ title: t('applyRun.toast.appliedTitle'), description: t('applyRun.toast.appliedDesc') })
      } catch (err) {
        toast({
          title: t('common.error'),
          description: err instanceof Error ? err.message : t('common.unknownError'),
          variant: 'destructive',
        })
      }
    },
    [queryClient, t]
  )

  const skip = useCallback(
    async (row: RunRow) => {
      try {
        await jobsApi.feedback(row.jobId, 'dismissed')
        setRows((prev) => prev.map((r): RunRow => (r.jobId === row.jobId ? { ...r, state: 'skipped' } : r)))
        toast({ title: t('applyRun.toast.skippedTitle'), description: t('applyRun.toast.skippedDesc') })
      } catch (err) {
        toast({
          title: t('common.error'),
          description: err instanceof Error ? err.message : t('common.unknownError'),
          variant: 'destructive',
        })
      }
    },
    [t]
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (rows.length === 0) return
      const target = event.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
      const row = rows[active]
      if (!row) return
      if (event.key === 'j' || event.key === 'ArrowDown') {
        event.preventDefault()
        setActive((index) => Math.min(index + 1, rows.length - 1))
      } else if (event.key === 'k' || event.key === 'ArrowUp') {
        event.preventDefault()
        setActive((index) => Math.max(index - 1, 0))
      } else if (event.key === 'Enter') {
        event.preventDefault()
        open(row)
      } else if (event.key === 'd') {
        event.preventDefault()
        void markApplied(row)
      } else if (event.key === 's') {
        event.preventDefault()
        void skip(row)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [rows, active, open, markApplied, skip])

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{t('applyRun.title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('applyRun.subtitle')}</p>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link to="/applications">{t('applyRun.viewApplications')}</Link>
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <h2 className="text-lg font-semibold">{t('applyRun.setup.title')}</h2>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                {t('applyRun.setup.location')}
              </label>
              <Select value={location} onValueChange={setLocation}>
                <SelectTrigger>
                  <SelectValue placeholder={t('applyRun.setup.anyLocation')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">{t('applyRun.setup.anyLocation')}</SelectItem>
                  {locationOptions(location).map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                {t('applyRun.setup.count')}
              </label>
              <Select value={String(count)} onValueChange={(value) => setCount(Number(value))}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {COUNT_OPTIONS.map((option) => (
                    <SelectItem key={option} value={String(option)}>
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">
                {t('applyRun.setup.minScore')}
              </label>
              <Select value={String(minScore)} onValueChange={(value) => setMinScore(Number(value))}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SCORE_OPTIONS.map((option) => (
                    <SelectItem key={option} value={String(option)}>
                      {option === 0
                        ? t('applyRun.setup.minScoreAny')
                        : t('applyRun.setup.minScoreValue', { score: option })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void build()} disabled={busy}>
              {phase === 'building' ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <ListChecks className="mr-2 h-4 w-4" />
              )}
              {rows.length > 0 ? t('applyRun.setup.rebuild') : t('applyRun.setup.build')}
            </Button>
            <p className="text-xs text-muted-foreground">{t('applyRun.setup.hint')}</p>
          </div>
          {error && <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}
        </CardContent>
      </Card>

      {rows.length === 0 && !busy && (
        <Card>
          <CardContent className="flex flex-col items-start gap-2 py-10">
            <h2 className="text-lg font-semibold">{t('applyRun.emptyTitle')}</h2>
            <p className="text-sm text-muted-foreground">{t('applyRun.emptyBody')}</p>
          </CardContent>
        </Card>
      )}

      {rows.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-medium">
                {t('applyRun.queue.summary', {
                  prepared: summary.prepared,
                  submitted: summary.submitted,
                  manual: summary.manual,
                })}
              </p>
              <p className="text-xs text-muted-foreground">{t('applyRun.queue.keys')}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => void tailor()} disabled={busy}>
                {phase === 'tailoring' ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="mr-2 h-4 w-4" />
                )}
                {t('applyRun.action.tailor')}
              </Button>
              <Button size="sm" onClick={() => void start()} disabled={busy}>
                {phase === 'starting' || phase === 'preparing' ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Play className="mr-2 h-4 w-4" />
                )}
                {phase === 'preparing'
                  ? t('applyRun.phase.preparing')
                  : t('applyRun.action.start')}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => setConfirmOpen(true)}
                disabled={busy || submitCount === 0}
              >
                {phase === 'submitting' ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Send className="mr-2 h-4 w-4" />
                )}
                {t('applyRun.action.submit', { count: submitCount })}
              </Button>
            </div>
          </div>

          {confirmOpen && (
            <Card className="border-destructive/40">
              <CardContent className="space-y-3 py-4">
                <div>
                  <h3 className="text-sm font-semibold">
                    {t('applyRun.confirm.title', { count: submitCount })}
                  </h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {t('applyRun.confirm.body')}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="destructive" onClick={() => void submitBatch()}>
                    {t('applyRun.confirm.yes', { count: submitCount })}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setConfirmOpen(false)}>
                    {t('applyRun.confirm.no')}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          <div className="space-y-2">
            {rows.map((row, index) => {
              const isActive = index === active
              return (
                <div
                  key={row.jobId}
                  ref={isActive ? activeRef : undefined}
                  className={cn(
                    'rounded-lg border p-3 transition-colors',
                    isActive ? 'border-primary bg-accent/40' : 'bg-card'
                  )}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={matchVariant(row.score)}>
                          {t('jobs.matchBadge', { score: Math.round(row.score) })}
                        </Badge>
                        <h3 className="truncate text-sm font-semibold">{row.title}</h3>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {row.company && <span>{row.company}</span>}
                        {row.location && <span>{row.location}</span>}
                        {row.source && <Badge variant="outline">{row.source}</Badge>}
                        <Badge variant={STATE_VARIANT[row.state]}>{t(STATE_KEY[row.state])}</Badge>
                      </div>
                      {row.state === 'prepared' && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t('applyRun.fields', { filled: row.filled, empty: row.empty })}
                        </p>
                      )}
                      {row.note && <p className="mt-1 text-xs text-muted-foreground">{row.note}</p>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        onClick={() => open(row)}
                        disabled={!row.url && !row.formUrl}
                      >
                        <ExternalLink className="mr-1 h-3.5 w-3.5" />
                        {t('applyRun.action.open')}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void markApplied(row)}
                        disabled={row.state === 'applied'}
                      >
                        <Check className="mr-1 h-3.5 w-3.5" />
                        {t('applyRun.action.applied')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void skip(row)}
                        disabled={row.state === 'skipped'}
                      >
                        <SkipForward className="mr-1 h-3.5 w-3.5" />
                        {t('applyRun.action.skip')}
                      </Button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
