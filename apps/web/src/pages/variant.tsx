import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { jobsApi, variantsApi } from '@/api'
import { cvStats, diffCounts, hasDiff, period, splitViolations } from '@/lib/variant'
import { ArrowLeft, Download, Loader2, ShieldAlert, ShieldCheck } from 'lucide-react'
import { toast } from '@/hooks/use-toast'
import { useI18n } from '@/i18n/provider'

const FORMATS = ['pdf', 'docx', 'txt'] as const

export function Variant() {
  const { t, formatDate } = useI18n()
  const { variantId = '' } = useParams()
  const [downloading, setDownloading] = useState<string | null>(null)

  const { data, isLoading, error } = useQuery({
    queryKey: ['variant', variantId],
    queryFn: () => variantsApi.get(variantId),
    enabled: variantId !== '',
  })

  const variant = data?.data

  const handleDownload = async (format: (typeof FORMATS)[number]) => {
    setDownloading(format)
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
    } catch (err) {
      toast({
        title: t('variant.downloadFailed'),
        description: err instanceof Error ? err.message : t('common.unknownError'),
        variant: 'destructive',
      })
    } finally {
      setDownloading(null)
    }
  }

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        {t('common.loading')}
      </div>
    )
  }

  if (error || !variant) {
    return (
      <div className="space-y-4">
        <Link to="/jobs">
          <Button variant="outline" size="sm">
            <ArrowLeft className="mr-2 h-4 w-4" />
            {t('variant.back')}
          </Button>
        </Link>
        <Card className="border-destructive/50">
          <CardHeader>
            <CardTitle className="text-base">{t('variant.notFound.title')}</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            {t('variant.notFound.body')}
          </CardContent>
        </Card>
      </div>
    )
  }

  const counts = diffCounts(variant.diffSummary)
  const stats = cvStats(variant.cv)
  const { blocking, warnings } = splitViolations(variant.violations)

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <Link to="/jobs" className="text-sm text-muted-foreground hover:underline">
            {t('variant.back')}
          </Link>
          <h1 className="mt-1 text-3xl font-bold tracking-tight">
            {variant.jobTitle ?? t('variant.title')}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {variant.jobCompany ?? t('variant.noJob')}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="secondary">{variant.template}</Badge>
            <span>{t('variant.created', { date: formatDate(variant.createdAt) })}</span>
            <span>
              {t('variant.stats', {
                roles: stats.roles,
                bullets: stats.bullets,
                skills: stats.skills,
              })}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {FORMATS.map((format) => (
            <Button
              key={format}
              variant="outline"
              size="sm"
              onClick={() => void handleDownload(format)}
              disabled={downloading === format}
            >
              {downloading === format ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Download className="mr-2 h-4 w-4" />
              )}
              {format.toUpperCase()}
            </Button>
          ))}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('variant.diff.title')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {!hasDiff(variant.diffSummary) && (
            <p className="text-sm text-muted-foreground">{t('variant.diff.none')}</p>
          )}
          {hasDiff(variant.diffSummary) && (
            <>
              {counts.total > 0 && (
                <p className="text-sm text-muted-foreground">
                  {t('variant.diff.counts', { added: counts.added, removed: counts.removed })}
                </p>
              )}
              {variant.diffSummary.reordered && (
                <Badge variant="secondary">{t('variant.diff.reordered')}</Badge>
              )}
              {counts.added > 0 && (
                <div>
                  <p className="text-sm font-medium text-green-600 dark:text-green-400">
                    {t('variant.diff.added')}
                  </p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                    {variant.diffSummary.added.map((text, index) => (
                      <li key={index}>{text}</li>
                    ))}
                  </ul>
                </div>
              )}
              {counts.removed > 0 && (
                <div>
                  <p className="text-sm font-medium text-destructive">{t('variant.diff.removed')}</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                    {variant.diffSummary.removed.map((text, index) => (
                      <li key={index}>{text}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('variant.violations.title')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {variant.violations.length === 0 && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <ShieldCheck className="h-4 w-4 text-green-600 dark:text-green-400" />
              {t('variant.violations.none')}
            </p>
          )}
          {variant.violations.length > 0 && (
            <ul className="space-y-2">
              {[...blocking, ...warnings].map((violation, index) => (
                <li key={index} className="flex items-start gap-2 text-sm">
                  {violation.blocking ? (
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                  ) : (
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-yellow-600 dark:text-yellow-400" />
                  )}
                  <div>
                    <p className="font-medium">
                      {violation.blocking
                        ? t('variant.violations.blocking')
                        : t('variant.violations.warning')}
                    </p>
                    <p className="text-muted-foreground">{violation.detail}</p>
                    <p className="mt-1 text-xs text-muted-foreground line-through">
                      {violation.rejectedText}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('variant.cv.title')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-6 text-sm">
          <div>
            <p className="text-lg font-semibold">{variant.cv.contact.name}</p>
            <p className="text-muted-foreground">
              {[variant.cv.contact.email, variant.cv.contact.phone, variant.cv.contact.location]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>

          {variant.cv.summary && (
            <div>
              <h2 className="mb-1 font-semibold">{t('variant.cv.summary')}</h2>
              <p className="whitespace-pre-wrap text-muted-foreground">{variant.cv.summary}</p>
            </div>
          )}

          <div>
            <h2 className="mb-2 font-semibold">{t('variant.cv.experience')}</h2>
            <div className="space-y-4">
              {variant.cv.experience.map((role, index) => {
                const range = period(role)
                return (
                  <div key={index}>
                    <p className="font-medium">
                      {role.title} · {role.company}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {[range.from, range.to ?? t('variant.cv.present')].filter(Boolean).join(' – ')}
                    </p>
                    <ul className="mt-1 list-disc space-y-1 pl-5">
                      {role.bullets.map((bullet, bulletIndex) => (
                        <li key={bulletIndex}>{bullet}</li>
                      ))}
                    </ul>
                  </div>
                )
              })}
            </div>
          </div>

          {variant.cv.education.length > 0 && (
            <div>
              <h2 className="mb-2 font-semibold">{t('variant.cv.education')}</h2>
              <ul className="space-y-1">
                {variant.cv.education.map((entry, index) => {
                  const range = period(entry)
                  return (
                    <li key={index}>
                      {[entry.degree, entry.field, entry.institution].filter(Boolean).join(' · ')}
                      <span className="text-muted-foreground">
                        {' '}
                        {[range.from, range.to].filter(Boolean).join(' – ')}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}

          {variant.cv.skills.length > 0 && (
            <div>
              <h2 className="mb-2 font-semibold">{t('variant.cv.skills')}</h2>
              <div className="flex flex-wrap gap-1">
                {variant.cv.skills.map((skill, index) => (
                  <Badge key={index} variant="secondary">
                    {skill}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {variant.cv.projects.length > 0 && (
            <div>
              <h2 className="mb-2 font-semibold">{t('variant.cv.projects')}</h2>
              <ul className="space-y-2">
                {variant.cv.projects.map((project, index) => (
                  <li key={index}>
                    <p className="font-medium">{project.name}</p>
                    <p className="text-muted-foreground">{project.description}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {variant.cv.certifications.length > 0 && (
            <div>
              <h2 className="mb-2 font-semibold">{t('variant.cv.certifications')}</h2>
              <ul className="space-y-1">
                {variant.cv.certifications.map((cert, index) => (
                  <li key={index}>
                    {[cert.name, cert.issuer, cert.date].filter(Boolean).join(' · ')}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
