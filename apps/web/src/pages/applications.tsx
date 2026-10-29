import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { applicationsApi } from '@/api'
import type { OutcomeRequest } from '@/types/api'
import { cn } from '@/lib/utils'
import { Loader2, FileText, Plus, Search, Filter, ChevronDown, ChevronUp } from 'lucide-react'
import { toast } from '@/hooks/use-toast'
import { useApplicationFilters } from '@/hooks/use-filters'
import { useI18n } from '@/i18n/provider'

const statusColors: Record<string, string> = {
  found: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200',
  shortlisted: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
  tailored: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300',
  applied: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
  replied: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900/30 dark:text-cyan-300',
  interview: 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300',
  offer: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
  rejected: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
  ghosted: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400',
}

const STATUS_VALUES = [
  'found',
  'shortlisted',
  'tailored',
  'applied',
  'replied',
  'interview',
  'offer',
  'rejected',
  'ghosted',
] as const

const OUTCOME_KINDS = ['replied', 'interview', 'offer', 'rejected', 'ghosted'] as const

/** Rows per request; the rest arrive as the user scrolls. */
const PAGE_SIZE = 10

export function Applications() {
  const { t, formatDate, formatRelative } = useI18n()
  const queryClient = useQueryClient()
  // The filters live in the URL, so a refresh, a shared link and the back
  // button all keep them.
  const { filters, update, searchInput, setSearchInput } = useApplicationFilters(STATUS_VALUES)
  const [expandedApps, setExpandedApps] = useState<Record<string, boolean>>({})

  const { data, isLoading, error, refetch, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useInfiniteQuery({
      queryKey: ['applications', 'list', filters],
      queryFn: ({ pageParam }) =>
        applicationsApi.list({
          status: filters.status || undefined,
          search: filters.search || undefined,
          limit: PAGE_SIZE,
          cursor: pageParam ?? undefined,
        }),
      initialPageParam: null as string | null,
      getNextPageParam: (lastPage) => lastPage.nextCursor,
    })

  const apps = data?.pages.flatMap((page) => page.data) ?? []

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

  const createMutation = useMutation({
    mutationFn: (jobId: string) => applicationsApi.create({ jobId, channel: 'url' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['applications'] })
      toast({ title: t('applications.toast.applied'), description: t('applications.toast.appliedDesc') })
    },
    onError: (err) => {
      toast({
        title: t('common.error'),
        description: err instanceof Error ? err.message : t('applications.toast.failedToApply'),
        variant: 'destructive',
      })
    },
  })

  const outcomeMutation = useMutation({
    mutationFn: ({
      applicationId,
      kind,
    }: {
      applicationId: string
      kind: OutcomeRequest['kind']
    }) => applicationsApi.outcome(applicationId, { kind }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['applications'] })
      toast({ title: t('applications.toast.updated'), description: t('applications.toast.outcomeRecorded') })
    },
    onError: (err) => {
      toast({
        title: t('common.error'),
        description: err instanceof Error ? err.message : t('applications.toast.failedToRecord'),
        variant: 'destructive',
      })
    },
  })

  const toggleExpand = (id: string) => {
    setExpandedApps(prev => ({ ...prev, [id]: !prev[id] }))
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight">{t('applications.title')}</h1>
      </div>

      <Card className="overflow-hidden" data-tour="applications">
        <CardHeader>
          <CardTitle>{t('applications.filterSearch')}</CardTitle>
        </CardHeader>
        <CardContent>
          {/* `gap-4` (not `space-y-4`): the space utility adds a top margin to
              every child but the first, which pushed the select and the button
              16px below the input. */}
          <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 items-center">
            <div>
              <label htmlFor="search" className="sr-only">{t('applications.searchLabel')}</label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="search"
                  placeholder={t('applications.searchPlaceholder')}
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  className="pl-10"
                />
              </div>
            </div>
            <div>
              <Select value={filters.status} onValueChange={(value) => update({ status: value })}>
                <SelectTrigger>
                  <SelectValue placeholder={t('applications.filterByStatus')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">{t('applications.status.all')}</SelectItem>
                  {STATUS_VALUES.map((status) => (
                    <SelectItem key={status} value={status}>
                      {t(`applications.status.${status}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button type="button" onClick={() => refetch()} disabled={isLoading} className="w-full sm:w-auto">
              {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Filter className="mr-2 h-4 w-4" />}
              {t('common.refresh')}
            </Button>
          </form>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-md bg-destructive/10 p-4 text-destructive">
          {t('applications.error', {
            message: error instanceof Error ? error.message : t('common.unknownError'),
          })}
        </div>
      )}

      {apps.length > 0 && (
        <div className="space-y-4">
          {apps.map((app) => {
            const isExpanded = expandedApps[app.applicationId]
            const statusColor = statusColors[app.status] || 'bg-gray-100 text-gray-800'
            return (
              <Card key={app.applicationId} className="overflow-hidden">
                <CardHeader className="pb-2">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="text-lg font-semibold truncate">
                          {app.jobTitle || `${app.jobId.slice(0, 8)}...`}
                        </h3>
                        <Badge className={cn(statusColor, 'capitalize')}>
                          {t(`applications.status.${app.status}`, app.status)}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-1 text-sm text-muted-foreground">
                        {app.jobCompany && <span>{app.jobCompany}</span>}
                        <span>{t('applications.cvVariant', { id: app.cvVariantId?.slice(0, 8) || '—' })}</span>
                        <span>{t('applications.channel', { channel: app.channel || '—' })}</span>
                        <span>
                          {t('applications.updated', {
                            value: app.updatedAt ? formatRelative(app.updatedAt) : '—',
                          })}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => toggleExpand(app.applicationId)}
                        className="whitespace-nowrap"
                      >
                        {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          if (app.jobUrl) {
                            window.open(app.jobUrl, '_blank', 'noopener,noreferrer')
                          } else {
                            createMutation.mutate(app.jobId)
                          }
                        }}
                        disabled={isLoading || createMutation.isPending}
                      >
                        {createMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
                        {app.jobUrl ? t('applications.openJob') : t('applications.apply')}
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                {isExpanded && (
                  <CardContent className="pt-0">
                    <div className="space-y-3 pt-4 border-t">
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div>
                          <label className="text-sm font-medium text-muted-foreground">{t('applications.applicationId')}</label>
                          <p className="font-mono text-sm">{app.applicationId}</p>
                        </div>
                        <div>
                          <label className="text-sm font-medium text-muted-foreground">{t('applications.jobId')}</label>
                          <p className="font-mono text-sm">{app.jobId}</p>
                        </div>
                        <div>
                          <label className="text-sm font-medium text-muted-foreground">{t('applications.cvVariantId')}</label>
                          <p className="font-mono text-sm">
                            {app.cvVariantId ? (
                              <Link
                                to={'/variants/' + app.cvVariantId}
                                className="underline underline-offset-2 hover:text-foreground"
                              >
                                {app.cvVariantId}
                              </Link>
                            ) : (
                              '—'
                            )}
                          </p>
                        </div>
                        <div>
                          <label className="text-sm font-medium text-muted-foreground">{t('applications.channelLabel')}</label>
                          <p>{app.channel || '—'}</p>
                        </div>
                        <div>
                          <label className="text-sm font-medium text-muted-foreground">{t('applications.appliedAt')}</label>
                          <p>{app.appliedAt ? formatDate(app.appliedAt) : t('applications.notApplied')}</p>
                        </div>
                        <div>
                          <label className="text-sm font-medium text-muted-foreground">{t('applications.updatedAt')}</label>
                          <p>{formatDate(app.updatedAt)}</p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {OUTCOME_KINDS.map(kind => (
                          <Button
                            key={kind}
                            variant="outline"
                            size="sm"
                            onClick={() => outcomeMutation.mutate({ applicationId: app.applicationId, kind })}
                            disabled={outcomeMutation.isPending}
                          >
                            {t('applications.mark', { status: t(`applications.status.${kind}`) })}
                          </Button>
                        ))}
                      </div>
                    </div>
                  </CardContent>
                )}
              </Card>
            )
          })}
        </div>
      )}

      {apps.length === 0 && !isLoading && (
        <div className="text-center py-12">
          <FileText className="mx-auto h-12 w-12 text-muted-foreground/50" />
          <h3 className="mt-4 text-lg font-medium">{t('applications.emptyTitle')}</h3>
          <p className="mt-2 text-muted-foreground">{t('applications.emptyBody')}</p>
        </div>
      )}

      {isLoading && apps.length === 0 && (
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

      {hasNextPage && (
        <div ref={sentinelRef} className="flex justify-center py-4">
          <Button
            variant="outline"
            onClick={() => void fetchNextPage()}
            disabled={isFetchingNextPage}
          >
            {isFetchingNextPage && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {isFetchingNextPage ? t('applications.loadingMore') : t('applications.loadMore')}
          </Button>
        </div>
      )}

      {!hasNextPage && apps.length > 0 && (
        <p className="py-4 text-center text-sm text-muted-foreground">
          {t('applications.endOfList')}
        </p>
      )}
    </div>
  )
}
