import { CvManager } from '@/components/cv-manager'
import { useI18n } from '@/i18n/provider'

export function Cv() {
  const { t } = useI18n()

  return (
    <div className="space-y-6 max-w-4xl">
      <div data-tour="cv-master">
        <h1 className="text-3xl font-bold tracking-tight">{t('cv.title')}</h1>
        <p className="text-sm text-muted-foreground">
          {t('cv.subtitle')}
        </p>
      </div>
      <CvManager />
    </div>
  )
}
