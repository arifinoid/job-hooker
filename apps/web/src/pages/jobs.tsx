import { useEffect, useRef, useState } from 'react'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { jobsApi, applicationsApi, settingsApi, applyApi } from '@/api'
import { Loader2, Briefcase, MapPin, Globe, Search, ChevronDown, ChevronUp, ExternalLink, Download, Bookmark, EyeOff, Eye, Ban } from 'lucide-react'
import { Link } from 'react-router-dom'
import { toast } from '@/hooks/use-toast'
import { useJobsFilters } from '@/hooks/use-filters'
import { TOUR_PREPARE_EVENT, TOUR_SAMPLE_QUERY } from '@/components/tour/tour-steps'
import { locationOptions } from '@/lib/locations'
import { normalizeDomain } from '@/lib/domains'
import { useI18n } from '@/i18n/provider'
import type { MatchInfo, ShortlistJob, TailorResponse } from '@/types/api'

const formatScore = (score: number) => `${Math.round(score * 100)}%`

const matchVariant = (score: number) =>
  score >= 80 ? 'success' : score >= 60 ? 'warning' : 'secondary'

const SENIORITY_LEVELS = ['junior', 'mid', 'senior', 'lead', 'principal'] as const

export function Jobs() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  // The search and the filters live in the URL, so a refresh, a shared link
  // and the back button all keep them.
  const { filters, update, searchInput, setSearchInput, hasFilters } =
    useJobsFilters(SENIORITY_LEVELS)
  // Rows per request; the rest arrive as the user scrolls.
  const PAGE_SIZE = 10
  const [expandedJobs, setExpandedJobs] = useState<Record<string, boolean>>({})
  const [tailorResults, setTailorResults] = useState<Record<string, TailorResponse>>({})
  // Variant id per job, also filled by the bulk run (which returns a report
  // instead of one full tailor response per posting).
  const [variantIds, setVariantIds] = useState<Record<string, string>>({})
  const [bulkPending, setBulkPending] = useState(false)
  const [downloading, setDownloading] = useState<string | null>(null)
  const [feedbackPending, setFeedbackPending] = useState<string | null>(null)
  const [blockPending, setBlockPending] = useState<string | null>(null)

  const matchTitle = (match: MatchInfo) =>
    `${t('jobs.matchTooltip', {
      skill: formatScore(match.subscores.skill),
      seniority: formatScore(match.subscores.seniority),
      location: formatScore(match.subscores.location),
      recency: formatScore(match.subscores.recency),
    })}
${match.reasons.join('\n')}`

  // Apply the stored search defaults once, so the settings have a real effect.
  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: settingsApi.get,
  })
  const [defaultsApplied, setDefaultsApplied] = useState(false)
  useEffect(() => {
    if (!settings?.data || defaultsApplied) return
    // A URL that already carries filters wins: the user asked for those.
    if (hasFilters) {
      setDefaultsApplied(true)
      return
    }
    const defaults = settings.data.searchDefaults
    // Written to the URL like any other filter, so the address bar always
    // says what is on the screen. replace: opening a page is not a step the
    // back button should return to.
    update(
      {
        query: defaults.keywords.join(' '),
        seniority: '',
        remote: defaults.remote,
        location: defaults.location,
      },
      { replace: true }
    )
    setDefaultsApplied(true)
  }, [settings, defaultsApplied, hasFilters, update])

  // Read inside the tour handler without resubscribing on every keystroke.
  const filtersRef = useRef(filters)
  filtersRef.current = filters

  // The onboarding tour asks for a sample search, so the Tailor and Apply
  // buttons the later steps point at are really on the screen. The saved
  // filters are dropped for the sample search: they are too narrow to show
  // anything on most databases, and an empty list teaches nothing.
  useEffect(() => {
    const onPrepare = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail
      if (detail !== 'show-jobs') return
      setDefaultsApplied(true)
      const current = filtersRef.current
      update(
        {
          ...current,
          query: current.query || TOUR_SAMPLE_QUERY,
          location: '',
          remote: false,
        },
        { replace: true }
      )
    }
    window.addEventListener(TOUR_PREPARE_EVENT, onPrepare)
    return () => window.removeEventListener(TOUR_PREPARE_EVENT, onPrepare)
  }, [])

  const {
    data: jobsData,
    isLoading,
    error,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: ['jobs', 'search', filters],
    queryFn: async ({ pageParam }) => {
      const params = {
        query: filters.query,
        seniority: filters.seniority || undefined,
        remote: filters.remote || undefined,
        location: filters.location || undefined,
        limit: PAGE_SIZE,
        cursor: pageParam ?? undefined,
      }
      try {
        return await jobsApi.shortlist(params)
      } catch (err) {
        // Without a master CV, still show search results (without match score).
        if (err instanceof Error && /master cv/i.test(err.message)) {
          return (await jobsApi.search(params)) as {
            data: ShortlistJob[]
            count: number
            nextCursor: string | null
          }
        }
        throw err
      }
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: hasFilters,
  })

  const jobs = jobsData?.pages.flatMap((page) => page.data) ?? []

  // Infinite scroll: load the next page when the sentinel enters the viewport.
  // The button inside it stays as the keyboard/fallback path.
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const node = sentinelRef.current
    if (!node || !hasNextPage) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !isFetchingNextPage) void fetchNextPage()
      },
      { rootMargin: '200px' }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage])

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    refetch()
  }

  const toggleExpand = (jobId: string) => {
    setExpandedJobs(prev => ({ ...prev, [jobId]: !prev[jobId] }))
  }

  const handleTailor = async (jobId: string) => {
    try {
      const result = await jobsApi.tailor({ jobId })
      if ('queued' in result.data) {
        toast({
          title: t('jobs.toast.tailoringQueued'),
          description: t('jobs.toast.tailoringQueuedDesc', { jobId: result.data.jobId }),
        })
      } else {
        const tailored = result.data as TailorResponse
        setTailorResults((prev) => ({ ...prev, [jobId]: tailored }))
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
    }
  }

  const handleTailorAll = async (jobIds: string[]) => {
    setBulkPending(true)
    try {
      const result = await jobsApi.tailorBulk({ jobIds })
      const data = result.data
      const variants: Record<string, string> = {}
      for (const item of data.items) {
        if (item.status === 'ok' && item.variantId) variants[item.jobId] = item.variantId
      }
      setVariantIds((prev) => ({ ...prev, ...variants }))
      const failed = data.items.filter((i) => i.status === 'failed')
      toast({
        title: t('jobs.toast.bulkTitle', {
          succeeded: data.succeeded,
          attempted: data.attempted,
        }),
        description:
          failed.length > 0
            ? t('jobs.toast.bulkFailedDesc', {
                count: failed.length,
                reason: failed[0]!.reason ?? t('common.unknownError'),
              })
            : data.skipped > 0
              ? t('jobs.toast.bulkSkippedDesc', { count: data.skipped })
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
          kind === 'saved'
            ? t('jobs.toast.savedDesc')
            : t('jobs.toast.dismissedDesc'),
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

  // Hides every posting that links to this portal, not just this row: the
  // server filters on the link's host, so the whole list has to be fetched
  // again afterwards.
  const handleBlockDomain = async (domain: string) => {
    setBlockPending(domain)
    try {
      const blocked = settings?.data.blockedDomains ?? []
      const saved = await settingsApi.save({ blockedDomains: [...blocked, domain] })
      // The cache is updated with what the server stored: blocking a second
      // portal from this page must not send a list that predates the first.
      queryClient.setQueryData(['settings'], saved)
      await refetch()
      toast({
        title: t('jobs.blocked', { domain }),
        description: t('jobs.blockedDescription'),
      })
    } catch (err) {
      toast({
        title: t('jobs.blockFailed', { domain }),
        description: err instanceof Error ? err.message : t('common.unknownError'),
        variant: 'destructive',
      })
    } finally {
      setBlockPending(null)
    }
  }

  const handleApply = async (jobId: string, url?: string | null, variantId?: string) => {
    // The window is opened synchronously: after an await the browser would
    // block the popup.
    const popup = window.open('', '_blank')
    try {
      const created = await applicationsApi.create({ jobId, channel: 'url', variantId })
      const applicationId = created.data.applicationId

      // The server fills the ATS form and stops at the review page. Nothing is
      // ever submitted: the review page shows what was written.
      const prepared = await applyApi.prepare({ applicationId })
      const result = prepared.data

      if (result.status === 'prepared') {
        if (popup) {
          popup.location.href = `/apply/review/${applicationId}`
        } else {
          window.open(`/apply/review/${applicationId}`, '_blank', 'noopener,noreferrer')
        }
        toast({
          title: t('jobs.toast.formPrepared'),
          description: t('jobs.toast.formPreparedDesc', { summary: result.summary }),
        })
        return
      }

      // The form could not be filled (host not allowed, no browser): the raw
      // link is the fallback, but the user has to know why.
      if (popup && url) {
        popup.location.href = url
      }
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

  const handleDownload = async (variantId: string, format: 'pdf' | 'docx' | 'txt') => {
    const key = `${variantId}-${format}`
    setDownloading(key)
    try {
      const { blob, filename } = await jobsApi.downloadVariant(variantId, format)
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(url)
      toast({ title: t('jobs.toast.cvReady'), description: t('jobs.toast.cvReadyDesc', { filename }) })
    } catch (err) {
      toast({
        title: t('jobs.toast.renderFailed'),
        description: err instanceof Error ? err.message : t('common.unknownError'),
        variant: 'destructive',
      })
    } finally {
      setDownloading(null)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight">{t('jobs.title')}</h1>
      </div>

      <Card className="overflow-hidden">
        <CardHeader>
          <CardTitle>{t('jobs.searchFilter')}</CardTitle>
        </CardHeader>
        <CardContent>
          {/* `gap-4` (not `space-y-4`): the space utility adds a top margin to
              every child but the first, which misaligned the filters. */}
          <form onSubmit={handleSearch} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 items-center">
            <div className="sm:col-span-2 lg:col-span-2">
              <label htmlFor="query" className="sr-only">{t('jobs.searchLabel')}</label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="query"
                  data-tour="jobs-search"
                  placeholder={t('jobs.searchPlaceholder')}
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  className="pl-10"
                />
              </div>
            </div>
            <div>
              <Select value={filters.seniority} onValueChange={(value) => update({ seniority: value })}>
                <SelectTrigger>
                  <SelectValue placeholder={t('jobs.seniority')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">{t('jobs.all')}</SelectItem>
                  {SENIORITY_LEVELS.map((level) => (
                    <SelectItem key={level} value={level}>
                      {t(`jobs.seniority.${level}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              {/* Same closed list as the default location in Settings, so the
                  two screens cannot disagree. A value that is not in the list
                  (an older free-text default, a shared URL) is kept as an
                  extra option instead of showing a blank control. */}
              <Select value={filters.location} onValueChange={(value) => update({ location: value })}>
                <SelectTrigger>
                  <SelectValue placeholder={t('jobs.location')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">{t('jobs.all')}</SelectItem>
                  {locationOptions(filters.location).map((loc) => (
                    <SelectItem key={loc.value} value={loc.value}>
                      {loc.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-end gap-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={filters.remote}
                  onChange={(e) => update({ remote: e.target.checked })}
                  className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
                />
                <span className="text-sm">{t('jobs.remoteOnly')}</span>
              </label>
              <Button type="submit" disabled={isLoading} className="w-full sm:w-auto">
                {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
                {t('jobs.search')}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-md bg-destructive/10 p-4 text-destructive">
          {t('jobs.error', {
            message: error instanceof Error ? error.message : t('common.unknownError'),
          })}
        </div>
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
            const isExpanded = expandedJobs[job.jobId]
            const match = job.match ?? tailorResults[job.jobId]?.match
            const tailor = tailorResults[job.jobId]
            const savePending = feedbackPending === `${job.jobId}:saved`
            const dismissPending = feedbackPending === `${job.jobId}:dismissed`
            const blockDomain = normalizeDomain(job.url)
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
                          <Badge variant="secondary" className="ml-2">{job.seniority}</Badge>
                        )}
                        <Badge variant="outline" className="ml-2">
                          {job.source}
                        </Badge>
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
                      {blockDomain && (
                        <Button
                          variant="ghost"
                          size="icon"
                          title={t('jobs.blockDomain', { domain: blockDomain })}
                          aria-label={t('jobs.blockDomain', { domain: blockDomain })}
                          onClick={() => handleBlockDomain(blockDomain)}
                          disabled={blockPending === blockDomain}
                        >
                          {blockPending === blockDomain ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Ban className="h-4 w-4" />
                          )}
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => toggleExpand(job.jobId)}
                        className="whitespace-nowrap"
                      >
                        {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        data-tour="jobs-tailor"
                        onClick={() => handleTailor(job.jobId)}
                        disabled={isLoading}
                      >
                        {t('jobs.tailorCv')}
                      </Button>
                      <Button
                        size="sm"
                        data-tour="jobs-apply"
                        onClick={() => handleApply(job.jobId, job.url, variantIds[job.jobId])}
                        disabled={isLoading}
                      >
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
                {tailor && (
                  <CardContent className="pt-0">
                    <div className="rounded-md border bg-muted/40 p-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">
                          {t('jobs.coverage', { score: formatScore(tailorResults[job.jobId]!.coverage.score) })}
                        </span>
                        <span className="text-muted-foreground">
                          {t('jobs.mustHave', { score: formatScore(tailorResults[job.jobId]!.coverage.mustHaveScore) })}
                        </span>
                        <span className="text-muted-foreground">
                          {t('jobs.violations', { count: tailorResults[job.jobId]!.violations.length })}
                        </span>
                        <span className="text-muted-foreground">
                          {t('jobs.variant', { id: tailorResults[job.jobId]!.variantId.slice(0, 8) })}
                        </span>
                        <Badge variant={tailor.fallbackReason ? 'secondary' : 'success'}>
                          {tailor.fallbackReason
                            ? t('jobs.deterministic', { reason: tailor.fallbackReason })
                            : t('jobs.aiTailored')}
                        </Badge>
                      </div>
                      {tailorResults[job.jobId]!.coverage.items.some((i) => i.bucket === 'missing') && (
                        <div className="mt-2 flex flex-wrap items-center gap-1 text-xs">
                          <span className="text-muted-foreground">{t('jobs.gap')}</span>
                          {tailorResults[job.jobId]!.coverage.items
                            .filter((i) => i.bucket === 'missing')
                            .sort((a, b) => b.weight - a.weight)
                            .slice(0, 10)
                            .map((i) => (
                              <span
                                key={i.term}
                                className="rounded bg-destructive/10 px-1.5 py-0.5 text-destructive"
                              >
                                {i.term}
                              </span>
                            ))}
                          {tailorResults[job.jobId]!.coverage.items.filter((i) => i.bucket === 'missing').length > 10 && (
                            <span className="text-muted-foreground">
                              {t('jobs.moreGaps', {
                                count: tailorResults[job.jobId]!.coverage.items.filter((i) => i.bucket === 'missing').length - 10,
                              })}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="mt-2 flex flex-wrap gap-2">
                        {(['pdf', 'docx'] as const).map((format) => (
                          <Button
                            key={format}
                            variant="outline"
                            size="sm"
                            data-tour="jobs-download"
                            onClick={() => handleDownload(tailorResults[job.jobId]!.variantId, format)}
                            disabled={downloading === `${tailorResults[job.jobId]!.variantId}-${format}`}
                          >
                            {downloading === `${tailorResults[job.jobId]!.variantId}-${format}` ? (
                              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                            ) : (
                              <Download className="mr-2 h-4 w-4" />
                            )}
                            {format.toUpperCase()}
                          </Button>
                        ))}
                        <Button variant="outline" size="sm" asChild>
                          <Link to={'/variants/' + tailorResults[job.jobId]!.variantId}>
                            <Eye className="mr-2 h-4 w-4" />
                            {t('jobs.viewCv')}
                          </Link>
                        </Button>
                      </div>
                      {tailorResults[job.jobId]!.violations.length > 0 && (
                        <ul className="mt-2 list-inside list-disc text-xs text-destructive">
                          {tailorResults[job.jobId]!.violations.slice(0, 3).map((v, i) => (
                            <li key={i}>{v.detail}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </CardContent>
                )}
                {!tailorResults[job.jobId] && variantIds[job.jobId] && (
                  <CardContent className="pt-0">
                    <div className="rounded-md border bg-muted/40 p-3 text-sm flex flex-wrap items-center gap-3">
                      <span className="font-medium">{t('jobs.tailoredForPosting')}</span>
                      <span className="text-muted-foreground">
                        {t('jobs.variant', { id: variantIds[job.jobId]!.slice(0, 8) })}
                      </span>
                      {(['pdf', 'docx'] as const).map((format) => (
                        <Button
                          key={format}
                          variant="outline"
                          size="sm"
                          data-tour="jobs-download"
                          onClick={() => handleDownload(variantIds[job.jobId]!, format)}
                          disabled={downloading === `${variantIds[job.jobId]!}-${format}`}
                        >
                          {downloading === `${variantIds[job.jobId]!}-${format}` ? (
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          ) : (
                            <Download className="mr-2 h-4 w-4" />
                          )}
                          {format.toUpperCase()}
                        </Button>
                      ))}
                      <Button variant="outline" size="sm" asChild>
                        <Link to={'/variants/' + variantIds[job.jobId]!}>
                          <Eye className="mr-2 h-4 w-4" />
                          {t('jobs.viewCv')}
                        </Link>
                      </Button>
                    </div>
                  </CardContent>
                )}
                {isExpanded && job.description && (
                  <CardContent className="pt-0">
                    <div className="prose prose-sm max-w-none text-sm text-muted-foreground whitespace-pre-wrap">
                      {job.description.slice(0, 2000)}{job.description.length > 2000 ? '...' : ''}
                    </div>
                  </CardContent>
                )}
              </Card>
            )
          })}
        </div>
      )}

      {hasNextPage && (
        <div ref={sentinelRef} className="flex justify-center py-4">
          <Button
            variant="outline"
            onClick={() => void fetchNextPage()}
            disabled={isFetchingNextPage}
          >
            {isFetchingNextPage && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {isFetchingNextPage ? t('jobs.loadingMore') : t('jobs.loadMore')}
          </Button>
        </div>
      )}

      {!hasNextPage && jobs.length > 0 && (
        <p className="py-4 text-center text-sm text-muted-foreground">
          {t('jobs.endOfList')}
        </p>
      )}

      {!isLoading && jobs.length === 0 && hasFilters && (
        <div className="text-center py-12">
          <Briefcase className="mx-auto h-12 w-12 text-muted-foreground/50" />
          <h3 className="mt-4 text-lg font-medium">{t('jobs.noMatchesTitle')}</h3>
          <p className="mt-2 text-muted-foreground">
            {t('jobs.noMatchesBody')}
          </p>
          <code className="mt-3 inline-block rounded bg-muted px-3 py-2 text-sm">
            docker compose exec api bun run cli ingest --limit 50
          </code>
        </div>
      )}

      {!hasFilters && !isLoading && (
        <div className="text-center py-12">
          <Briefcase className="mx-auto h-12 w-12 text-muted-foreground/50" />
          <h3 className="mt-4 text-lg font-medium">{t('jobs.startSearchTitle')}</h3>
          <p className="mt-2 text-muted-foreground">{t('jobs.startSearchBody')}</p>
        </div>
      )}

      {isLoading && jobs.length === 0 && (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => (
            <Card key={i} className="animate-pulse">
              <CardHeader>
                <div className="h-6 bg-muted w-3/4" />
                <div className="h-4 bg-muted w-1/2 mt-2" />
              </CardHeader>
              <CardContent>
                <div className="h-4 bg-muted w-full" />
                <div className="h-4 bg-muted w-2/3 mt-2" />
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
