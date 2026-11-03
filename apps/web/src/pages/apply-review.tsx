import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { AnswersFields } from '@/components/answers-fields'
import { answerBankApi, applyApi, applicationsApi } from '@/api'
import { Input } from '@/components/ui/input'
import { ExternalLink, Loader2, RefreshCw, Save, ShieldCheck } from 'lucide-react'
import type { ApplicationAnswers, PrepareApplicationResponse } from '@/types/api'
import { useI18n } from '@/i18n/provider'
import { toast } from '@/hooks/use-toast'

/**
 * The review page of one prepared application.
 *
 * The autofill fills the form and stops: this page shows what was written,
 * what was left empty, and the submit controls that were never touched. The
 * user opens the ATS form and submits it by hand.
 *
 * It also owns this application's answers (JH-059). The form is filled from
 * the global answers in Settings, but an edit here is stored on the
 * application itself, so one posting can answer "notice period: 30 days"
 * differently from another. Re-filling the form uses the answers on screen.
 */
export function ApplyReview() {
  const { applicationId = '' } = useParams()
  const { t, formatDate } = useI18n()
  const queryClient = useQueryClient()

  const { data, isLoading, error } = useQuery({
    queryKey: ['apply', 'review', applicationId],
    queryFn: () => applyApi.review(applicationId),
    enabled: Boolean(applicationId),
  })

  const { data: answersData, isLoading: answersLoading } = useQuery({
    queryKey: ['application-answers', applicationId],
    queryFn: () => applicationsApi.answers(applicationId),
    enabled: Boolean(applicationId),
  })

  const [form, setForm] = useState<ApplicationAnswers | null>(null)
  // What the user typed for each question the fill could not answer.
  const [bankDrafts, setBankDrafts] = useState<Record<string, string>>({})
  useEffect(() => {
    if (answersData?.data.answers && !form) setForm(answersData.data.answers)
  }, [answersData, form])

  const saveAnswers = useMutation({
    mutationFn: (values: ApplicationAnswers) =>
      applicationsApi.saveAnswers(applicationId, values),
    onSuccess: (res) => {
      setForm(res.data.answers)
      void queryClient.invalidateQueries({ queryKey: ['application-answers', applicationId] })
      toast({ title: t('applyReview.answers.saved') })
    },
    onError: (err) => {
      toast({
        title: t('applyReview.answers.saveFailed'),
        description: err instanceof Error ? err.message : t('common.unknownError'),
        variant: 'destructive',
      })
    },
  })

  // Re-filling saves the answers on screen first, so an edit is never lost
  // between typing and pressing the button.
  const reprepare = useMutation({
    mutationFn: async () => {
      if (form) await applicationsApi.saveAnswers(applicationId, form)
      return applyApi.prepare({ applicationId })
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['apply', 'review', applicationId] })
      void queryClient.invalidateQueries({ queryKey: ['application-answers', applicationId] })
      toast({ title: t('applyReview.answers.reprepared') })
    },
    onError: (err) => {
      toast({
        title: t('applyReview.answers.reprepareFailed'),
        description: err instanceof Error ? err.message : t('common.unknownError'),
        variant: 'destructive',
      })
    },
  })

  // Saving an answer is what makes the second form cheaper than the first:
  // the question is stored once and matched by its exact wording later.
  const saveBankAnswer = useMutation({
    mutationFn: (input: { question: string; answer: string; company: string | null }) => {
      // A question that names the company ("Have you ever worked for Figma
      // before?") must not be answered on another company's form.
      const company = (input.company ?? '').trim()
      const scoped =
        company.length >= 3 && input.question.toLowerCase().includes(company.toLowerCase())
      return answerBankApi.save({
        question: input.question,
        answer: input.answer,
        scope: scoped ? 'company' : 'generic',
        company: scoped ? company : undefined,
      })
    },
    onSuccess: (_result, variables) => {
      setBankDrafts((drafts) => ({ ...drafts, [variables.question]: '' }))
      void queryClient.invalidateQueries({ queryKey: ['answer-bank'] })
      toast({ title: t('applyReview.bank.saved') })
      // Fill the form again, now with the answer that was just stored.
      reprepare.mutate()
    },
    onError: (err) => {
      toast({
        title: t('applyReview.bank.saveFailed'),
        description: err instanceof Error ? err.message : t('common.unknownError'),
        variant: 'destructive',
      })
    },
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

      <Card>
        <CardHeader>
          <CardTitle>{t('applyReview.answers.title')}</CardTitle>
          <CardDescription>
            {answersData?.data.overridden
              ? t('applyReview.answers.overridden')
              : t('applyReview.answers.global')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {answersLoading || !form ? (
            <div className="h-24 animate-pulse rounded-lg border" />
          ) : (
            <>
              <AnswersFields value={form} onChange={setForm} idPrefix="application" />
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => saveAnswers.mutate(form)} disabled={saveAnswers.isPending}>
                  {saveAnswers.isPending ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="mr-2 h-4 w-4" />
                  )}
                  {t('applyReview.answers.save')}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => reprepare.mutate()}
                  disabled={reprepare.isPending}
                >
                  {reprepare.isPending ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="mr-2 h-4 w-4" />
                  )}
                  {t('applyReview.answers.reprepare')}
                </Button>
              </div>
            </>
          )}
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
            <ul className="space-y-3 text-sm">
              {unknown.map((text, index) => (
                <li key={`${index}-${text}`} className="space-y-2">
                  <p>? {text}</p>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                      value={bankDrafts[text] ?? ''}
                      placeholder={t('applyReview.bank.placeholder')}
                      aria-label={t('applyReview.bank.answerFor', { question: text })}
                      onChange={(e) =>
                        setBankDrafts((drafts) => ({ ...drafts, [text]: e.target.value }))
                      }
                    />
                    <Button
                      size="sm"
                      onClick={() =>
                        saveBankAnswer.mutate({
                          question: text,
                          answer: (bankDrafts[text] ?? '').trim(),
                          company: report.company ?? null,
                        })
                      }
                      disabled={!(bankDrafts[text] ?? '').trim() || saveBankAnswer.isPending}
                    >
                      {t('applyReview.bank.save')}
                    </Button>
                  </div>
                </li>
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
