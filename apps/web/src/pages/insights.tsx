import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { insightsApi } from '@/api'
import type { InsightsBucket } from '@/types/api'
import {
  barWidth,
  deltaText,
  percent,
  samplesShort,
  score,
  sinceValue,
  topBuckets,
  weightChanges,
  type WeightKey,
} from '@/lib/insights'
import { Loader2, RefreshCw, TrendingUp } from 'lucide-react'
import { useI18n } from '@/i18n/provider'

/**
 * The ranges the page offers. `days: null` asks the server for everything.
 *
 * `value` doubles as the catalog suffix and as the query string, so a refresh
 * or a shared link keeps the range without a second source of truth.
 */
const SINCE_OPTIONS = [
  { value: 'all', days: null },
  { value: 'd30', days: 30 },
  { value: 'd90', days: 90 },
  { value: 'd365', days: 365 },
] as const

type SinceValue = (typeof SINCE_OPTIONS)[number]['value']

/** The catalog key of a scoring dimension. */
const WEIGHT_LABEL: Record<WeightKey, string> = {
  skill: 'insights.weights.skill',
  seniority: 'insights.weights.seniority',
  location: 'insights.weights.location',
  recency: 'insights.weights.recency',
}

/** One dimension of the answer rate. */
function BucketTable({ title, buckets }: { title: string; buckets: InsightsBucket[] }) {
  const { t } = useI18n()
  const rows = topBuckets(buckets)
  if (rows.length === 0) return null

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-2 pr-2 font-medium">{t('insights.buckets.key')}</th>
              <th className="py-2 font-medium text-right">{t('insights.buckets.applications')}</th>
              <th className="py-2 font-medium text-right">{t('insights.buckets.responded')}</th>
              <th className="py-2 pl-4 font-medium">{t('insights.buckets.rate')}</th>
              <th className="py-2 font-medium text-right">{t('insights.buckets.avgScore')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="border-t">
                <td className="py-2 pr-2 capitalize">{row.key}</td>
                <td className="py-2 text-right tabular-nums">{row.applications}</td>
                <td className="py-2 text-right tabular-nums">{row.responded}</td>
                <td className="py-2 pl-4">
                  <div className="flex items-center gap-2">
                    <div className="h-2 w-24 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${barWidth(row.responseRate)}%` }}
                      />
                    </div>
                    <span className="tabular-nums text-muted-foreground">
                      {percent(row.responseRate)}
                    </span>
                  </div>
                </td>
                <td className="py-2 text-right tabular-nums">{score(row.avgScore)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  )
}

export function Insights() {
  const { t, formatDate } = useI18n()
  const [params, setParams] = useSearchParams()

  const requested = params.get('since') as SinceValue | null
  const option = SINCE_OPTIONS.find((entry) => entry.value === requested) ?? SINCE_OPTIONS[0]

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['insights', option.value],
    queryFn: () => insightsApi.get({ since: sinceValue(option.days) }),
  })

  const insights = data?.data
  const totals = insights?.totals
  const weights = insights?.weights
  const changes = weights ? weightChanges(weights.current, weights.proposed) : []
  const short = weights ? samplesShort(weights) : 0

  const headline = [
    {
      key: 'applications',
      label: t('insights.totals.applications'),
      value: String(totals?.applications ?? 0),
      detail: t('insights.totals.pending', { count: totals?.pending ?? 0 }),
    },
    {
      key: 'callback',
      label: t('insights.totals.callbackRate'),
      value: percent(totals?.callbackRate ?? null),
      detail: t('insights.totals.answeredDetail', {
        responded: totals?.responded ?? 0,
        rejected: totals?.rejected ?? 0,
        ghosted: totals?.ghosted ?? 0,
      }),
    },
    {
      key: 'answered',
      label: t('insights.totals.answered'),
      value: String(totals?.terminal ?? 0),
      detail: t('insights.totals.answeredOf', { total: totals?.applications ?? 0 }),
    },
    {
      key: 'score',
      label: t('insights.totals.avgScore'),
      value: score(totals?.avgScore ?? null),
      // A missing average is a dash; "Answered —" would read like a bug.
      detail:
        totals?.avgScoreResponded === null || totals?.avgScoreResponded === undefined
          ? t('insights.totals.scoreDetailEmpty', {
              rejected: score(totals?.avgScoreRejected ?? null),
            })
          : t('insights.totals.scoreDetail', {
              responded: score(totals.avgScoreResponded),
              rejected: score(totals.avgScoreRejected),
            }),
    },
  ]

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{t('insights.title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('insights.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          <Select
            value={option.value}
            onValueChange={(value) =>
              setParams(value === SINCE_OPTIONS[0].value ? {} : { since: value })
            }
          >
            <SelectTrigger className="w-40" aria-label={t('insights.since.label')}>
              <SelectValue placeholder={t('insights.since.label')} />
            </SelectTrigger>
            <SelectContent>
              {SINCE_OPTIONS.map((entry) => (
                <SelectItem key={entry.value} value={entry.value}>
                  {t(`insights.since.${entry.value}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={() => void refetch()} disabled={isFetching}>
            {isFetching ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="mr-2 h-4 w-4" />
            )}
            {t('common.refresh')}
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-md bg-destructive/10 p-4 text-destructive">
          {t('insights.error', {
            message: error instanceof Error ? error.message : t('common.unknownError'),
          })}
        </div>
      )}

      {isLoading && (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <Card key={i} className="animate-pulse">
              <CardHeader className="pb-2">
                <div className="h-4 w-1/2 bg-muted" />
              </CardHeader>
              <CardContent>
                <div className="h-8 w-1/3 bg-muted" />
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {insights && insights.totals.applications === 0 && (
        <Card>
          <CardContent className="py-12 text-center">
            <TrendingUp className="mx-auto h-12 w-12 text-muted-foreground/50" />
            <h2 className="mt-4 text-lg font-medium">{t('insights.empty.title')}</h2>
            <p className="mt-2 text-muted-foreground">{t('insights.empty.body')}</p>
          </CardContent>
        </Card>
      )}

      {insights && insights.totals.applications > 0 && (
        <>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {headline.map((card) => (
              <Card key={card.key}>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium">{card.label}</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold tabular-nums">{card.value}</div>
                  <p className="mt-1 text-xs text-muted-foreground">{card.detail}</p>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('insights.weights.title')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {changes.length === 0 && weights && (
                <div className="space-y-1">
                  <p className="text-sm">
                    {t('insights.weights.notEnough', {
                      samples: weights.samples,
                      minSamples: weights.minSamples,
                    })}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {t('insights.weights.needMore', { count: short })}
                  </p>
                </div>
              )}

              {changes.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-muted-foreground">
                        <th className="py-2 font-medium">{t('insights.weights.dimension')}</th>
                        <th className="py-2 font-medium text-right">{t('insights.weights.current')}</th>
                        <th className="py-2 font-medium text-right">{t('insights.weights.proposed')}</th>
                        <th className="py-2 font-medium text-right">{t('insights.weights.delta')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {changes.map((change) => (
                        <tr key={change.key} className="border-t">
                          <td className="py-2">{t(WEIGHT_LABEL[change.key])}</td>
                          <td className="py-2 text-right tabular-nums">{change.from.toFixed(2)}</td>
                          <td className="py-2 text-right tabular-nums">{change.to.toFixed(2)}</td>
                          <td className="py-2 text-right tabular-nums">{deltaText(change.delta)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <p className="text-xs text-muted-foreground">{t('insights.weights.advisory')}</p>
            </CardContent>
          </Card>

          <BucketTable title={t('insights.buckets.skill')} buckets={insights.bySkill} />
          <BucketTable title={t('insights.buckets.seniority')} buckets={insights.bySeniority} />
          <BucketTable title={t('insights.buckets.location')} buckets={insights.byLocation} />
          <BucketTable title={t('insights.buckets.scoreBand')} buckets={insights.byScoreBand} />
          <BucketTable title={t('insights.buckets.channel')} buckets={insights.byChannel} />

          {insights.notes.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">{t('insights.notes.title')}</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                  {insights.notes.map((note, index) => (
                    <li key={index}>{note}</li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          <p className="text-center text-xs text-muted-foreground">
            {t('insights.generated', { date: formatDate(insights.generatedAt) })}
          </p>
        </>
      )}
    </div>
  )
}
