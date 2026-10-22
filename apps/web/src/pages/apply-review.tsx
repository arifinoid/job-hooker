import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { applyApi } from '@/api'
import { ExternalLink, Loader2, ShieldCheck } from 'lucide-react'
import type { PrepareApplicationResponse } from '@/types/api'

/**
 * The review page of one prepared application.
 *
 * The autofill fills the form and stops: this page shows what was written,
 * what was left empty, and the submit controls that were never touched. The
 * user opens the ATS form and submits it by hand.
 */
export function ApplyReview() {
  const { applicationId = '' } = useParams()

  const { data, isLoading, error } = useQuery({
    queryKey: ['apply', 'review', applicationId],
    queryFn: () => applyApi.review(applicationId),
    enabled: Boolean(applicationId),
  })

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading the review…
      </div>
    )
  }

  if (error || !data) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>No review</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            This application was not prepared. Run the autofill first, or apply by hand.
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
            Review before you submit
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={review.status === 'prepared' ? 'success' : 'warning'}>
              {review.status}
            </Badge>
            <span className="text-sm text-muted-foreground">
              Prepared {new Date(review.preparedAt).toLocaleString()}
            </span>
          </div>

          <p className="text-sm">
            {report.summary ?? 'The form was prepared.'} Nothing was submitted: the submit
            button was never clicked.
          </p>

          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <a href={review.formUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="mr-2 h-4 w-4" />
                Open the application form
              </a>
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Open the form, check the answers, and press submit yourself. The values below are
            what the autofill wrote into the form.
          </p>
        </CardContent>
      </Card>

      {report.reason && (
        <Card>
          <CardHeader>
            <CardTitle>Why the form was not filled</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">{report.reason}</p>
          </CardContent>
        </Card>
      )}

      {filled.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Filled ({filled.length})</CardTitle>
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
            <CardTitle>Left empty ({skipped.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-2 text-sm text-muted-foreground">
              These fields had no answer. Fill them in yourself if the form asks for them.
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
            <CardTitle>Unknown fields ({unknown.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-2 text-sm text-muted-foreground">
              The autofill could not map these fields, so it left them alone.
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
            <CardTitle>Submit controls ({submitControls.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-2 text-sm text-muted-foreground">
              These controls were deliberately left alone. Pressing them is your job.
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
            <CardTitle>Review screenshot</CardTitle>
          </CardHeader>
          <CardContent>
            <img
              src={applyApi.screenshotUrl(review.applicationId)}
              alt="The application form as the autofill left it"
              className="w-full rounded-md border"
            />
          </CardContent>
        </Card>
      )}
    </div>
  )
}
