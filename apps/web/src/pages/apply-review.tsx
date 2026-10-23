import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { applyApi } from '@/api'
import { ExternalLink, Loader2, ShieldCheck } from 'lucide-react'
import type { PrepareApplicationResponse } from '@/types/api'
import { useI18n } from '@/i18n/provider'

/**
 * The review page of one prepared application.
 *
 * The autofill fills the form and stops: this page shows what was written,
 * what was left empty, and the submit controls that were never touched. The
 * user opens the ATS form and submits it by hand.
 */
export function ApplyReview() {
  const { applicationId = '' } = useParams()
  const { t, formatDate } = useI18n()

  const { data, isLoading, error } = useQuery({
    queryKey: ['apply', 'review', applicationId],
    queryFn: () => applyApi.review(applicationId),
    enabled: Boolean(applicationId),
  })

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        {t('applyReview.loading')}
      </div>
    )
  }

  if (error || !data) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t('applyReview.noReview')}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            {t('applyReview.noReviewBody')}
          </p>
        </CardContent>
      </Card>
    )
  }

  const review = data.data
  const report = review.report as Partial<PrepareApplicationResponse>
  const filled = report.filled ?? []
  const skipped = report.skipped ?? []
  const unknown = report.unknown ?? []
  const submitControls = report.submitControls ?? []

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5" />
            {t('applyReview.title')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={review.status === 'prepared' ? 'success' : 'warning'}>
              {review.status}
            </Badge>
            <span className="text-sm text-muted-foreground">
              {t('applyReview.prepared', { value: formatDate(review.preparedAt) })}
            </span>
          </div>

          <p className="text-sm">
            {t('applyReview.summary', {
              summary: report.summary ?? t('applyReview.summaryFallback'),
            })}
          </p>

          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <a href={review.formUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="mr-2 h-4 w-4" />
                {t('applyReview.openForm')}
              </a>
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {t('applyReview.hint')}
          </p>
        </CardContent>
      </Card>

      {report.reason && (
        <Card>
          <CardHeader>
            <CardTitle>{t('applyReview.notFilled')}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">{report.reason}</p>
          </CardContent>
        </Card>
      )}

      {filled.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t('applyReview.filled', { count: filled.length })}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1 text-sm">
              {filled.map((text) => (
                <li key={text}>+ {text}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {skipped.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t('applyReview.leftEmpty', { count: skipped.length })}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-2 text-sm text-muted-foreground">
              {t('applyReview.leftEmptyHint')}
            </p>
            <ul className="space-y-1 text-sm">
              {skipped.map((text) => (
                <li key={text}>- {text}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {unknown.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t('applyReview.unknown', { count: unknown.length })}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-2 text-sm text-muted-foreground">
              {t('applyReview.unknownHint')}
            </p>
            <ul className="space-y-1 text-sm">
              {unknown.map((text) => (
                <li key={text}>? {text}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {submitControls.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t('applyReview.submitControls', { count: submitControls.length })}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-2 text-sm text-muted-foreground">
              {t('applyReview.submitControlsHint')}
            </p>
            <ul className="space-y-1 text-sm">
              {submitControls.map((text) => (
                <li key={text}>- {text}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {review.hasScreenshot && (
        <Card>
          <CardHeader>
            <CardTitle>{t('applyReview.screenshot')}</CardTitle>
          </CardHeader>
          <CardContent>
            <img
              src={applyApi.screenshotUrl(review.applicationId)}
              alt={t('applyReview.screenshotAlt')}
              className="w-full rounded-md border"
            />
          </CardContent>
        </Card>
      )}
    </div>
  )
}
