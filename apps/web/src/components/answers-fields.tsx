import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useI18n } from '@/i18n/provider'
import type { ApplicationAnswers } from '@/types/api'

interface AnswersFieldsProps {
  value: ApplicationAnswers
  onChange: (value: ApplicationAnswers) => void
  /**
   * Prefix for the field ids. Two forms can be mounted with the same labels
   * (Settings and the apply review), so the ids must not collide.
   */
  idPrefix?: string
}

/**
 * The application answers form (JH-032), shared by Settings and the apply
 * review page.
 *
 * It only renders the fields; each screen owns its own save button, because
 * saving here means something different: the global answers in Settings, one
 * application's answers on the review page.
 */
export function AnswersFields({ value, onChange, idPrefix = 'answers' }: AnswersFieldsProps) {
  const { t } = useI18n()
  const id = (name: string) => `${idPrefix}-${name}`

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor={id('work-authorization')}>{t('settings.answers.workAuthorization')}</Label>
          <Select
            value={value.workAuthorization}
            onValueChange={(next) =>
              onChange({ ...value, workAuthorization: next as ApplicationAnswers['workAuthorization'] })
            }
          >
            <SelectTrigger id={id('work-authorization')}>
              <SelectValue placeholder={t('settings.answers.select')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="unknown">{t('settings.answers.workAuthUnknown')}</SelectItem>
              <SelectItem value="authorized">{t('settings.answers.workAuthAuthorized')}</SelectItem>
              <SelectItem value="sponsorship">{t('settings.answers.workAuthSponsorship')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label htmlFor={id('remote-preference')}>{t('settings.answers.workSetup')}</Label>
          <Select
            value={value.remotePreference}
            onValueChange={(next) =>
              onChange({ ...value, remotePreference: next as ApplicationAnswers['remotePreference'] })
            }
          >
            <SelectTrigger id={id('remote-preference')}>
              <SelectValue placeholder={t('settings.answers.select')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">{t('settings.answers.workSetupAny')}</SelectItem>
              <SelectItem value="remote">{t('settings.answers.workSetupRemote')}</SelectItem>
              <SelectItem value="hybrid">{t('settings.answers.workSetupHybrid')}</SelectItem>
              <SelectItem value="onsite">{t('settings.answers.workSetupOnsite')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label htmlFor={id('notice-period')}>{t('settings.answers.noticePeriod')}</Label>
          <Input
            id={id('notice-period')}
            type="number"
            min="0"
            max="365"
            placeholder="30"
            value={value.noticePeriodDays ?? ''}
            onChange={(e) =>
              onChange({
                ...value,
                noticePeriodDays: e.target.value === '' ? null : Number(e.target.value),
              })
            }
          />
        </div>
        <div>
          <Label htmlFor={id('available-from')}>{t('settings.answers.availableFrom')}</Label>
          <Input
            id={id('available-from')}
            type="date"
            value={value.availableFrom}
            onChange={(e) => onChange({ ...value, availableFrom: e.target.value })}
          />
        </div>
        <div>
          <Label htmlFor={id('salary-expectation')}>{t('settings.answers.salaryExpectation')}</Label>
          <Input
            id={id('salary-expectation')}
            placeholder={t('settings.answers.salaryExpectationPlaceholder')}
            value={value.salaryExpectation}
            onChange={(e) => onChange({ ...value, salaryExpectation: e.target.value })}
          />
        </div>
        <div>
          <Label htmlFor={id('salary-currency')}>{t('settings.answers.currency')}</Label>
          <Input
            id={id('salary-currency')}
            placeholder={t('settings.answers.currencyPlaceholder')}
            value={value.salaryCurrency}
            onChange={(e) => onChange({ ...value, salaryCurrency: e.target.value })}
          />
        </div>
      </div>

      <div className="space-y-2">
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-input"
            checked={value.willingToSponsor === true}
            onChange={(e) => onChange({ ...value, willingToSponsor: e.target.checked ? true : null })}
          />
          <span className="text-sm">{t('settings.answers.sponsorship')}</span>
        </label>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-input"
            checked={value.willingToRelocate === true}
            onChange={(e) => onChange({ ...value, willingToRelocate: e.target.checked ? true : null })}
          />
          <span className="text-sm">{t('settings.answers.relocate')}</span>
        </label>
      </div>

      <div>
        <Label htmlFor={id('additional-notes')}>{t('settings.answers.additionalNotes')}</Label>
        <textarea
          id={id('additional-notes')}
          rows={3}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          placeholder={t('settings.answers.additionalNotesPlaceholder')}
          value={value.additionalNotes}
          onChange={(e) => onChange({ ...value, additionalNotes: e.target.value })}
        />
      </div>

      <p className="text-xs text-muted-foreground">{t('settings.answers.emptyHint')}</p>
    </>
  )
}
