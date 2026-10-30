import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { jobsApi, applicationsApi, applyApi } from '@/api'
import {
  Loader2,
  Briefcase,
  MapPin,
  Globe,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Bookmark,
  EyeOff,
  ListChecks,
} from 'lucide-react'
import { toast } from '@/hooks/use-toast'
import { useI18n } from '@/i18n/provider'
import type { MatchInfo, TailorResponse } from '@/types/api'

const formatScore = (score: number) => `${Math.round(score * 100)}%`

const matchVariant = (score: number) =>
  score >= 80 ? 'success' : score >= 60 ? 'warning' : 'secondary'

/** How many best matches the page shows. It is a shortlist, not a search. */
const SHORTLIST_SIZE = 20

/**
 * The dedicated shortlist (JH-057).
 *
 * /jobs is a search screen: it starts from a query and a set of filters. The
 * shortlist is the opposite — no query, no filters, just the best matches for
 * the current master CV, ordered by score, with the ones the user dismissed
 * already gone. That is why it gets its own page instead of being the default
 * state of /jobs.
 */
export function Shortlist() {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [variantIds, setVariantIds] = useState<Record<string, string>>({})
  const [pending, setPending] = useState<string | null>(null)
  const [bulkPending, setBulkPending] = useState(false)
  const [feedbackPending, setFeedbackPending] = useState<string | null>(null)

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['shortlist', SHORTLIST_SIZE],
    queryFn: () => jobsApi.shortlist({ query: '', limit: SHORTLIST_SIZE }),
    // A missing master CV is a 422 the page explains itself; retrying it would
    // just repeat the same answer.
    retry: false,
  })

  const jobs = data?.data ?? []
  const noMasterCv = error instanceof Error && /master cv/i.test(error.message)

  const matchTitle = (match: MatchInfo) =>
    `${t('jobs.matchTooltip', {
      skill: formatScore(match.subscores.skill),
      seniority: formatScore(match.subscores.seniority),
      location: formatScore(match.subscores.location),
      recency: formatScore(match.subscores.recency),
    })}
${match.reasons.join('\n')}`

  const handleTailor = async (jobId: string) => {
    setPending(jobId)
    try {
      const result = await jobsApi.tailor({ jobId })
      if ('queued' in result.data) {
        toast({
          title: t('jobs.toast.tailoringQueued'),
          description: t('jobs.toast.tailoringQueuedDesc', { jobId: result.data.jobId }),
        })
      } else {
        const tailored = result.data as TailorResponse
        setVariantIds((prev) => ({ ...prev, [jobId]: tailored.variantId }))
        toast({
          title: t('jobs.toast.cvTailored'),
          description: t('jobs.toast.cvTailoredDesc', { variant: tailored.variantId.slice(0, 8) }),
        })
      }
    } catch (err) {
      toast({
        title: t('common.error'),
        description: err instanceof Error ? err.message : t('jobs.toast.failedToTailor'),
        variant: 'destructive',
      })
    } finally {
      setPending(null)
    }
  }

  const handleTailorAll = async (jobIds: string[]) => {
    setBulkPending(true)
    try {
      const result = await jobsApi.tailorBulk({ jobIds })
      const variants: Record<string, string> = {}
      for (const item of result.data.items) {
        if (item.status === 'ok' && item.variantId) variants[item.jobId] = item.variantId
      }
      setVariantIds((prev) => ({ ...prev, ...variants }))
      const failed = result.data.items.filter((i) => i.status === 'failed')
      toast({
        title: t('jobs.toast.bulkTitle', {
          succeeded: result.data.succeeded,
          attempted: result.data.attempted,
        }),
        description:
          failed.length > 0
            ? t('jobs.toast.bulkFailedDesc', {
                count: failed.length,
                reason: failed[0]!.reason ?? t('common.unknownError'),
              })
            : result.data.skipped > 0
              ? t('jobs.toast.bulkSkippedDesc', { count: result.data.skipped })
              : t('jobs.toast.bulkOkDesc'),
        variant: failed.length > 0 ? 'destructive' : 'default',
      })
    } catch (err) {
      toast({
        title: t('jobs.toast.bulkFailed'),
        description: err instanceof Error ? err.message : t('common.unknownError'),
        variant: 'destructive',
      })
    } finally {
      setBulkPending(false)
    }
  }

  const handleFeedback = async (jobId: string, kind: 'saved' | 'dismissed') => {
    setFeedbackPending(`${jobId}:${kind}`)
    try {
      await jobsApi.feedback(jobId, kind)
      await refetch()
      toast({
        title: kind === 'saved' ? t('jobs.toast.jobSaved') : t('jobs.toast.jobDismissed'),
        description:
          kind === 'saved' ? t('jobs.toast.savedDesc') : t('jobs.toast.dismissedDesc'),
      })
    } catch (err) {
      toast({
        title: t('jobs.toast.feedbackFailed'),
        description: err instanceof Error ? err.message : t('common.unknownError'),
        variant: 'destructive',
      })
    } finally {
      setFeedbackPending(null)
    }
  }

  const handleApply = async (jobId: string, url?: string | null, variantId?: string) => {
    // Opened synchronously: after an await the browser blocks the popup.
    const popup = window.open('', '_blank')
    try {
      const created = await applicationsApi.create({ jobId, channel: 'url', variantId })
      const applicationId = created.data.applicationId
      const prepared = await applyApi.prepare({ applicationId })
      const result = prepared.data

      if (result.status === 'prepared') {
        if (popup) popup.location.href = `/apply/review/${applicationId}`
        else window.open(`/apply/review/${applicationId}`, '_blank', 'noopener,noreferrer')
        toast({
          title: t('jobs.toast.formPrepared'),
          description: t('jobs.toast.formPreparedDesc', { summary: result.summary }),
        })
        return
      }

      if (popup && url) popup.location.href = url
      toast({
        title: t('jobs.toast.appRecorded'),
        description: result.reason ?? t('jobs.toast.notFilledDesc'),
        variant: 'destructive',
      })
    } catch (err) {
      if (popup) popup.close()
      toast({
        title: t('common.error'),
        description: err instanceof Error ? err.message : t('jobs.toast.failedToApply'),
        variant: 'destructive',
      })
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{t('shortlist.title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('shortlist.subtitle')}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isLoading}>
          {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          {t('common.refresh')}
        </Button>
      </div>

      {noMasterCv && (
        <Card>
          <CardContent className="flex flex-col items-start gap-3 py-10">
            <ListChecks className="h-10 w-10 text-muted-foreground" />
            <div>
              <h2 className="text-lg font-semibold">{t('shortlist.noCvTitle')}</h2>
              <p className="text-sm text-muted-foreground">{t('shortlist.noCvBody')}</p>
            </div>
            <Button asChild>
              <Link to="/cv">{t('shortlist.goToCv')}</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {error && !noMasterCv && (
        <div className="rounded-md bg-destructive/10 p-4 text-destructive">
          {t('jobs.error', {
            message: error instanceof Error ? error.message : t('common.unknownError'),
          })}
        </div>
      )}

      {!isLoading && !error && jobs.length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-start gap-2 py-10">
            <h2 className="text-lg font-semibold">{t('shortlist.emptyTitle')}</h2>
            <p className="text-sm text-muted-foreground">{t('shortlist.emptyBody')}</p>
          </CardContent>
        </Card>
      )}

      {jobs.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {t('jobs.resultCount', { count: jobs.length })}
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleTailorAll(jobs.map((job) => job.jobId))}
              disabled={bulkPending}
            >
              {bulkPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('jobs.tailorAll', { count: jobs.length })}
            </Button>
          </div>

          {jobs.map((job) => {
            const isExpanded = expanded[job.jobId]
            const match = job.match
            const variantId = variantIds[job.jobId]
            const savePending = feedbackPending === `${job.jobId}:saved`
            const dismissPending = feedbackPending === `${job.jobId}:dismissed`

            return (
              <Card key={job.jobId} className="overflow-hidden">
                <CardHeader className="pb-2">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <h3 className="text-lg font-semibold truncate">{job.title}</h3>
                      <div className="flex flex-wrap items-center gap-2 mt-1 text-sm text-muted-foreground">
                        {job.company && (
                          <span className="flex items-center gap-1 font-medium text-foreground">
                            <Briefcase className="h-3.5 w-3.5" />
                            {job.company}
                          </span>
                        )}
                        {job.location && (
                          <span className="flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5" />
                            {job.location}
                          </span>
                        )}
                        {job.remote && (
                          <span className="flex items-center gap-1">
                            <Globe className="h-3.5 w-3.5" />
                            {t('jobs.remote')}
                          </span>
                        )}
                        {job.seniority && (
                          <Badge variant="secondary" className="ml-2">
                            {job.seniority}
                          </Badge>
                        )}
                        {job.source && (
                          <Badge variant="outline" className="ml-2">
                            {job.source}
                          </Badge>
                        )}
                        {match && (
                          <Badge
                            variant={matchVariant(match.score)}
                            className="ml-2"
                            title={matchTitle(match)}
                            aria-label={t('jobs.matchAria', { score: match.score })}
                          >
                            {t('jobs.matchBadge', { score: match.score })}
                          </Badge>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {match && (
                        <>
                          <Button
                            variant={match.feedback === 'saved' ? 'secondary' : 'outline'}
                            size="icon"
                            title={match.feedback === 'saved' ? t('jobs.alreadySaved') : t('jobs.saveMatch')}
                            aria-label={match.feedback === 'saved' ? t('jobs.alreadySaved') : t('jobs.saveMatch')}
                            onClick={() => handleFeedback(job.jobId, 'saved')}
                            disabled={savePending || dismissPending}
                          >
                            {savePending ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Bookmark className={`h-4 w-4 ${match.feedback === 'saved' ? 'fill-current' : ''}`} />
                            )}
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            title={t('jobs.dismissTitle')}
                            aria-label={t('jobs.dismissAria')}
                            onClick={() => handleFeedback(job.jobId, 'dismissed')}
                            disabled={savePending || dismissPending}
                          >
                            {dismissPending ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <EyeOff className="h-4 w-4" />
                            )}
                          </Button>
                        </>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setExpanded((prev) => ({ ...prev, [job.jobId]: !prev[job.jobId] }))}
                      >
                        {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleTailor(job.jobId)}
                        disabled={pending === job.jobId}
                      >
                        {pending === job.jobId && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        {t('jobs.tailorCv')}
                      </Button>
                      {variantId && (
                        <Button variant="secondary" size="sm" asChild>
                          <Link to={`/variants/${variantId}`}>{t('jobs.viewCv')}</Link>
                        </Button>
                      )}
                      <Button size="sm" onClick={() => handleApply(job.jobId, job.url, variantId)}>
                        {t('jobs.apply')}
                      </Button>
                      <a
                        href={
                          job.url ||
                          `https://google.com/search?q=${encodeURIComponent(job.title + ' ' + (job.company || ''))}`
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        title={job.url ? t('jobs.openOriginal') : t('jobs.searchWeb')}
                      >
                        <Button variant="ghost" size="icon">
                          <ExternalLink className="h-4 w-4" />
                        </Button>
                      </a>
                    </div>
                  </div>
                </CardHeader>
                {isExpanded && (
                  <CardContent className="pt-0">
                    {job.description ? (
                      <p className="whitespace-pre-line text-sm text-muted-foreground">
                        {job.description}
                      </p>
                    ) : (
                      <p className="text-sm text-muted-foreground">{t('shortlist.noDescription')}</p>
                    )}
                    {match && match.reasons.length > 0 && (
                      <ul className="mt-3 list-disc pl-5 text-sm text-muted-foreground">
                        {match.reasons.map((reason) => (
                          <li key={reason}>{reason}</li>
                        ))}
                      </ul>
                    )}
                  </CardContent>
                )}
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
