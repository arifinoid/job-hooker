import { useEffect, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { answerBankApi, answersApi, healthApi, ingestApi, sessionApi, settingsApi, sourcesApi } from '@/api'
import { cn } from '@/lib/utils'
import type { ApplicationAnswers } from '@/types/api'
import { Loader2, Database, Server, Cpu, HardDrive, RefreshCw, Save, TestTube, CheckCircle, AlertCircle, ChevronDown, ChevronUp, Settings2, KeyRound, LogOut, ClipboardList, Compass, Languages, Ban, Plus, X, BookOpen } from 'lucide-react'
import { toast } from '@/hooks/use-toast'
import { POPULAR_LOCATIONS, locationOptions } from '@/lib/locations'
import { LLM_PROVIDERS, isKnownProvider, modelOptions } from '@/lib/llm'
import { useTour } from '@/components/tour/tour-provider'
import { AnswersFields } from '@/components/answers-fields'
import { useI18n } from '@/i18n/provider'
import { sourceDotClass, sourceTextClass } from '@/lib/source-status'
import { normalizeDomain } from '@/lib/domains'

export function Settings() {
  const queryClient = useQueryClient()
  const { start: startTour } = useTour()
  const { t, locale, setLocale, formatDate, formatRelative } = useI18n()
  const [ingestKeywords, setIngestKeywords] = useState('')
  const [ingestLocation, setIngestLocation] = useState('')
  const [ingestLimit, setIngestLimit] = useState(100)
  const [blockedInput, setBlockedInput] = useState('')
  const [bankQuestion, setBankQuestion] = useState('')
  const [bankAnswer, setBankAnswer] = useState('')
  const [bankScope, setBankScope] = useState<'generic' | 'company'>('generic')
  const [bankCompany, setBankCompany] = useState('')
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    health: true,
    sources: true,
    blocked: true,
    preferences: true,
    language: true,
    answers: true,
    bank: true,
    session: false,
    ingest: true,
    database: true,
  })

  const { data: health, isLoading: healthLoading, refetch: refetchHealth } = useQuery({
    queryKey: ['health'],
    queryFn: healthApi.check,
    refetchInterval: 30000,
  })

  const { data: sources, isLoading: sourcesLoading, refetch: refetchSources } = useQuery({
    queryKey: ['sources', 'health'],
    queryFn: sourcesApi.health,
    refetchInterval: 60000,
  })

  const { data: session } = useQuery({
    queryKey: ['session'],
    queryFn: sessionApi.status,
  })

  const { data: answers, isLoading: answersLoading } = useQuery({
    queryKey: ['answers'],
    queryFn: answersApi.get,
  })

  const [answerForm, setAnswerForm] = useState<ApplicationAnswers | null>(null)
  const [answersLoaded, setAnswersLoaded] = useState(false)

  useEffect(() => {
    if (!answers?.data || answersLoaded) return
    setAnswerForm(answers.data)
    setAnswersLoaded(true)
  }, [answers, answersLoaded])

  const saveAnswersMutation = useMutation({
    mutationFn: (values: ApplicationAnswers) => answersApi.save(values),
    onSuccess: (result) => {
      setAnswerForm(result.data)
      queryClient.invalidateQueries({ queryKey: ['answers'] })
      toast({ title: t('settings.toast.answersSaved') })
    },
    onError: (err) => {
      toast({
        title: t('settings.toast.answersSaveFailed'),
        description: err instanceof Error ? err.message : t('common.unknownError'),
        variant: 'destructive',
      })
    },
  })

  const {
    data: settings,
    isLoading: settingsLoading,
    isError: settingsError,
    refetch: refetchSettings,
  } = useQuery({
    queryKey: ['settings'],
    queryFn: settingsApi.get,
  })

  const [defaultKeywords, setDefaultKeywords] = useState('')
  const [defaultLocation, setDefaultLocation] = useState('')
  const [defaultRemote, setDefaultRemote] = useState(false)
  const [llmProvider, setLlmProvider] = useState('nvidia')
  const [llmModel, setLlmModel] = useState('')
  const [llmEnabled, setLlmEnabled] = useState(false)
  const [alertWebhook, setAlertWebhook] = useState('')
  const [apiToken, setApiToken] = useState('')
  const [settingsLoaded, setSettingsLoaded] = useState(false)

  // Fill the form once, when the stored settings arrive.
  useEffect(() => {
    if (!settings?.data || settingsLoaded) return
    setDefaultKeywords(settings.data.searchDefaults.keywords.join(', '))
    setDefaultLocation(settings.data.searchDefaults.location)
    setDefaultRemote(settings.data.searchDefaults.remote)
    setLlmProvider(settings.data.llm.provider)
    setLlmModel(settings.data.llm.model)
    setLlmEnabled(settings.data.llmEnabled)
    setSettingsLoaded(true)
  }, [settings, settingsLoaded])

  const saveSettingsMutation = useMutation({
    mutationFn: (patch: Parameters<typeof settingsApi.save>[0]) => settingsApi.save(patch),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['settings'] })
      toast({
        title: t('settings.toast.settingsSaved'),
        description: result.data.updatedAt
          ? t('settings.toast.settingsStoredAt', { value: formatDate(result.data.updatedAt) })
          : t('settings.toast.settingsStored'),
      })
    },
    onError: (err) => {
      toast({
        title: t('settings.toast.settingsSaveFailed'),
        description: err instanceof Error ? err.message : t('common.unknownError'),
        variant: 'destructive',
      })
    },
  })

  const blockedDomains = settings?.data.blockedDomains ?? []

  const blocklistMutation = useMutation({
    mutationFn: (domains: string[]) => settingsApi.save({ blockedDomains: domains }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] })
      // The list of jobs is filtered by the same list on the server.
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
      toast({ title: t('settings.blocked.saved') })
    },
    onError: (err) => {
      toast({
        title: t('settings.blocked.failed'),
        description: err instanceof Error ? err.message : t('common.unknownError'),
        variant: 'destructive',
      })
    },
  })

  const addBlockedDomain = () => {
    const domain = normalizeDomain(blockedInput)
    if (!domain) {
      toast({
        title: t('settings.blocked.invalid', { value: blockedInput.trim() }),
        variant: 'destructive',
      })
      return
    }
    setBlockedInput('')
    if (blockedDomains.includes(domain)) return
    blocklistMutation.mutate([...blockedDomains, domain])
  }

  const removeBlockedDomain = (domain: string) => {
    blocklistMutation.mutate(blockedDomains.filter((entry) => entry !== domain))
  }

  const { data: bank, isLoading: bankLoading } = useQuery({
    queryKey: ['answer-bank'],
    queryFn: answerBankApi.list,
  })
  const bankEntries = bank?.data ?? []

  const saveBankEntry = useMutation({
    mutationFn: () =>
      answerBankApi.save({
        question: bankQuestion,
        answer: bankAnswer,
        scope: bankScope,
        company: bankScope === 'company' ? bankCompany : undefined,
      }),
    onSuccess: () => {
      setBankQuestion('')
      setBankAnswer('')
      setBankCompany('')
      void queryClient.invalidateQueries({ queryKey: ['answer-bank'] })
      toast({ title: t('settings.bank.saved') })
    },
    onError: (err) => {
      toast({
        title: t('settings.bank.saveFailed'),
        description: err instanceof Error ? err.message : t('common.unknownError'),
        variant: 'destructive',
      })
    },
  })

  const removeBankEntry = useMutation({
    mutationFn: (id: string) => answerBankApi.remove(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['answer-bank'] })
      toast({ title: t('settings.bank.removed') })
    },
  })

  const loginMutation = useMutation({
    mutationFn: (token: string) => sessionApi.login(token),
    onSuccess: () => {
      setApiToken('')
      queryClient.invalidateQueries({ queryKey: ['session'] })
      toast({ title: t('settings.toast.signedIn'), description: t('settings.toast.signedInDesc') })
    },
    onError: (err) => {
      toast({
        title: t('settings.toast.signInFailed'),
        description: err instanceof Error ? err.message : t('common.unknownError'),
        variant: 'destructive',
      })
    },
  })

  const logoutMutation = useMutation({
    mutationFn: () => sessionApi.logout(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['session'] })
      toast({ title: t('settings.toast.signedOut') })
    },
  })

  const ingestMutation = useMutation({
    mutationFn: (data: { keywords?: string[]; location?: string; limit?: number; concurrency?: number; dryRun?: boolean }) =>
      ingestApi.run(data),
    onSuccess: (result) => {
      if ('queued' in result.data) {
        toast({
          title: t('settings.toast.ingestQueued'),
          description: t('settings.toast.ingestQueuedDesc', { jobId: result.data.jobId }),
        })
      } else {
        toast({
          title: t('settings.toast.ingestCompleted'),
          description: t('settings.toast.ingestCompletedDesc', {
            inserted: result.data.inserted,
            updated: result.data.updated,
            records: result.data.records,
          }),
        })
      }
      queryClient.invalidateQueries({ queryKey: ['sources'] })
    },
    onError: (err) => {
      toast({
        title: t('settings.toast.ingestFailed'),
        description: err instanceof Error ? err.message : t('common.unknownError'),
        variant: 'destructive',
      })
    },
  })

  const ingestResult = ingestMutation.data?.data
  const ingestSummary = !ingestResult
    ? null
    : 'queued' in ingestResult
      ? t('settings.ingest.queued', { jobId: ingestResult.jobId })
      : t('settings.ingest.completed', {
          inserted: ingestResult.inserted,
          updated: ingestResult.updated,
          records: ingestResult.records,
        })

  const toggleSection = (section: string) => {
    setExpandedSections(prev => ({ ...prev, [section]: !prev[section] }))
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight">{t('settings.title')}</h1>
      </div>

      {/* Health Section */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div className="flex items-center gap-3">
            <div className={cn(
              'flex h-8 w-8 items-center justify-center rounded-md bg-green-100 dark:bg-green-900/30',
              health?.ok ? '' : 'bg-red-100 dark:bg-red-900/30'
            )}>
              {health?.ok ? <CheckCircle className="h-5 w-5 text-green-600 dark:text-green-400" /> : <AlertCircle className="h-5 w-5 text-red-600 dark:text-red-400" />}
            </div>
            <div>
              <CardTitle>{t('settings.health.title')}</CardTitle>
              <CardDescription>{t('settings.health.description')}</CardDescription>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={() => toggleSection('health')} className="h-8 w-8">
            {expandedSections.health ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
        </CardHeader>
        {expandedSections.health && (
          <CardContent>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="p-4 rounded-lg border">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Server className="h-4 w-4" />
                  <span>{t('settings.health.service')}</span>
                </div>
                <div className={cn('text-2xl font-bold mt-1', health?.ok ? 'text-green-600' : 'text-red-600')}>
                  {health?.ok ? t('settings.health.healthy') : t('settings.health.down')}
                </div>
              </div>
              <div className="p-4 rounded-lg border">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Database className="h-4 w-4" />
                  <span>{t('settings.health.version')}</span>
                </div>
                <div className="text-2xl font-bold mt-1 font-mono text-sm">{health?.version || '—'}</div>
              </div>
              <div className="p-4 rounded-lg border">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <RefreshCw className="h-4 w-4" />
                  <span>{t('settings.health.lastCheck')}</span>
                </div>
                <div className="text-2xl font-bold mt-1 text-sm">{t('settings.health.justNow')}</div>
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={() => refetchHealth()} disabled={healthLoading} className="mt-4">
              <RefreshCw className={cn('mr-2 h-4 w-4', healthLoading && 'animate-spin')} />
              {t('common.refresh')}
            </Button>
          </CardContent>
        )}
      </Card>

      {/* Sources Health Section */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-blue-100 dark:bg-blue-900/30">
              <Cpu className="h-5 w-5 text-blue-600 dark:text-blue-400" />
            </div>
            <div>
              <CardTitle>{t('settings.sources.title')}</CardTitle>
              <CardDescription>{t('settings.sources.description')}</CardDescription>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={() => toggleSection('sources')} className="h-8 w-8">
            {expandedSections.sources ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
        </CardHeader>
        {expandedSections.sources && (
          <CardContent>
            {sourcesLoading ? (
              <div className="space-y-3">
                {[1, 2, 3, 4, 5].map(i => (
                  <div key={i} className="flex items-center justify-between p-3 animate-pulse">
                    <div className="h-5 bg-muted w-32 rounded" />
                    <div className="h-5 bg-muted w-24 rounded" />
                    <div className="h-5 bg-muted w-20 rounded" />
                  </div>
                ))}
              </div>
            ) : sources && sources.data && sources.data.length > 0 ? (
              <div className="space-y-2">
                {sources.data.map((source) => (
                  <div key={source.source} className="flex items-center justify-between p-3 rounded-lg border">
                    <div className="flex items-center gap-3">
                      <div className={cn(
                        'h-2.5 w-2.5 rounded-full',
                        sourceDotClass(source.lastStatus)
                      )} />
                      <span className="font-medium capitalize">{source.source}</span>
                    </div>
                    <div className="flex items-center gap-4 text-sm text-muted-foreground">
                      <span className={cn('capitalize',
                        sourceTextClass(source.lastStatus)
                      )}>
                        {source.lastStatus}
                      </span>
                      <span>{t('settings.sources.records', { count: source.records })}</span>
                      <span>{t('settings.sources.runs7d', { count: source.runs7d })}</span>
                      <span>{t('settings.sources.failures7d', { count: source.failures7d })}</span>
                      <span>
                        {source.lastRunAt
                          ? formatRelative(source.lastRunAt)
                          : t('settings.sources.never')}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground">{t('settings.sources.empty')}</p>
            )}
            <Button variant="outline" size="sm" onClick={() => refetchSources()} disabled={sourcesLoading} className="mt-4">
              <RefreshCw className={cn('mr-2 h-4 w-4', sourcesLoading && 'animate-spin')} />
              {t('common.refresh')}
            </Button>
          </CardContent>
        )}
      </Card>

      {/* Blocked Portals Section */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-rose-100 dark:bg-rose-900/30">
              <Ban className="h-5 w-5 text-rose-600 dark:text-rose-400" />
            </div>
            <div>
              <CardTitle>{t('settings.blocked.title')}</CardTitle>
              <CardDescription>{t('settings.blocked.description')}</CardDescription>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={() => toggleSection('blocked')} className="h-8 w-8">
            {expandedSections.blocked ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
        </CardHeader>
        {expandedSections.blocked && (
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">{t('settings.blocked.hint')}</p>
            <div className="flex gap-2">
              <Input
                id="blocked-domain"
                placeholder={t('settings.blocked.placeholder')}
                value={blockedInput}
                onChange={(e) => setBlockedInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addBlockedDomain()
                  }
                }}
              />
              <Button
                variant="outline"
                onClick={addBlockedDomain}
                disabled={!blockedInput.trim() || blocklistMutation.isPending}
              >
                <Plus className="mr-2 h-4 w-4" />
                {t('settings.blocked.add')}
              </Button>
            </div>
            {blockedDomains.length === 0 ? (
              <p className="text-muted-foreground">{t('settings.blocked.empty')}</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {blockedDomains.map((domain) => (
                  <Badge key={domain} variant="secondary" className="gap-1 pr-1">
                    {domain}
                    <button
                      type="button"
                      aria-label={t('settings.blocked.remove', { domain })}
                      title={t('settings.blocked.remove', { domain })}
                      onClick={() => removeBlockedDomain(domain)}
                      disabled={blocklistMutation.isPending}
                      className="rounded-full p-0.5 hover:bg-muted-foreground/20"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                ))}
              </div>
            )}
          </CardContent>
        )}
      </Card>

      {/* Preferences Section */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-emerald-100 dark:bg-emerald-900/30">
              <Settings2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div>
              <CardTitle>{t('settings.prefs.title')}</CardTitle>
              <CardDescription>{t('settings.prefs.description')}</CardDescription>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={() => toggleSection('preferences')} className="h-8 w-8">
            {expandedSections.preferences ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
        </CardHeader>
        {expandedSections.preferences && (
          <CardContent className="space-y-4">
            {settingsError && (
              <div className="flex items-center justify-between rounded-md border border-destructive/50 bg-destructive/5 px-3 py-2">
                <p className="text-sm text-destructive">{t('settings.error.loadFailed')}</p>
                <Button variant="outline" size="sm" onClick={() => void refetchSettings()}>
                  {t('common.retry')}
                </Button>
              </div>
            )}
            {settingsLoading ? (
              <div className="h-20 animate-pulse rounded-lg border" />
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="default-keywords">{t('settings.prefs.defaultKeywords')}</Label>
                    <Input
                      id="default-keywords"
                      placeholder={t('settings.prefs.defaultKeywordsPlaceholder')}
                      value={defaultKeywords}
                      onChange={(e) => setDefaultKeywords(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="default-location">{t('settings.prefs.defaultLocation')}</Label>
                    {/* The same closed list as the filter on /jobs. Keeping a
                        value that is not in the list as an extra option means
                        an older free-text default survives instead of being
                        shown as an empty control. */}
                    <Select value={defaultLocation} onValueChange={setDefaultLocation}>
                      <SelectTrigger id="default-location">
                        <SelectValue placeholder={t('settings.prefs.defaultLocationAny')} />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="">{t('settings.prefs.defaultLocationAny')}</SelectItem>
                        {locationOptions(defaultLocation).map((loc) => (
                          <SelectItem key={loc.value} value={loc.value}>
                            {loc.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex items-center gap-2 sm:col-span-2">
                    <input
                      id="default-remote"
                      type="checkbox"
                      className="h-4 w-4 rounded border-input"
                      checked={defaultRemote}
                      onChange={(e) => setDefaultRemote(e.target.checked)}
                    />
                    <Label htmlFor="default-remote">{t('settings.prefs.remoteOnly')}</Label>
                  </div>
                </div>

                <Separator />

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="llm-provider">{t('settings.prefs.llmProvider')}</Label>
                    <Select value={llmProvider} onValueChange={setLlmProvider}>
                      <SelectTrigger id="llm-provider">
                        <SelectValue placeholder={t('settings.prefs.llmProviderPlaceholder')} />
                      </SelectTrigger>
                      <SelectContent>
                        {LLM_PROVIDERS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                        {/* A provider saved before this became a dropdown (or
                            one added to the backend first) must stay visible,
                            otherwise saving the form would overwrite it. */}
                        {llmProvider !== '' && !isKnownProvider(llmProvider) && (
                          <SelectItem value={llmProvider}>{llmProvider}</SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="llm-model">{t('settings.prefs.llmModel')}</Label>
                    <Select value={llmModel} onValueChange={setLlmModel}>
                      <SelectTrigger id="llm-model">
                        <SelectValue placeholder={t('settings.prefs.llmModelDefault')} />
                      </SelectTrigger>
                      <SelectContent>
                        {/* An empty model means "whatever LLM_MODEL the
                            environment set", which is what the backend falls
                            back to. */}
                        <SelectItem value="">{t('settings.prefs.llmModelDefault')}</SelectItem>
                        {modelOptions(llmProvider, llmModel).map((model) => (
                          <SelectItem key={model} value={model}>
                            {model}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t('settings.prefs.llmKeyHint')}
                    </p>
                  </div>
                </div>

                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-900 dark:bg-amber-950/30">
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 rounded border-input"
                      checked={llmEnabled}
                      onChange={(e) => setLlmEnabled(e.target.checked)}
                    />
                    <span>
                      <span className="font-medium">{t('settings.prefs.allowLlm')}</span>
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {t('settings.prefs.allowLlmHint')}
                      </span>
                    </span>
                  </label>
                </div>

                <Separator />

                <div>
                  <Label htmlFor="alert-webhook">{t('settings.prefs.webhook')}</Label>
                  <Input
                    id="alert-webhook"
                    type="password"
                    placeholder={
                      settings?.data.hasAlertWebhook
                        ? t('settings.prefs.webhookStored')
                        : t('settings.prefs.webhookPlaceholder')
                    }
                    value={alertWebhook}
                    onChange={(e) => setAlertWebhook(e.target.value)}
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t('settings.prefs.webhookHint')}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    onClick={() =>
                      saveSettingsMutation.mutate({
                        searchDefaults: {
                          keywords: defaultKeywords.split(',').map((k) => k.trim()).filter(Boolean),
                          location: defaultLocation,
                          remote: defaultRemote,
                        },
                        llm: { provider: llmProvider, model: llmModel },
                        llmEnabled,
                        ...(alertWebhook.trim() ? { alertWebhook: alertWebhook.trim() } : {}),
                      })
                    }
                    disabled={saveSettingsMutation.isPending}
                  >
                    {saveSettingsMutation.isPending ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        {t('common.saving')}
                      </>
                    ) : (
                      <>
                        <Save className="mr-2 h-4 w-4" />
                        {t('settings.prefs.save')}
                      </>
                    )}
                  </Button>
                  {settings?.data.hasAlertWebhook && (
                    <Button
                      variant="outline"
                      onClick={() => saveSettingsMutation.mutate({ clearAlertWebhook: true })}
                      disabled={saveSettingsMutation.isPending}
                    >
                      {t('settings.prefs.clearWebhook')}
                    </Button>
                  )}
                </div>
              </>
            )}
          </CardContent>
        )}
      </Card>

      {/* Language Section */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-teal-100 dark:bg-teal-900/30">
              <Languages className="h-5 w-5 text-teal-600 dark:text-teal-400" />
            </div>
            <div>
              <CardTitle>{t('settings.locale.title')}</CardTitle>
              <CardDescription>{t('settings.locale.description')}</CardDescription>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={() => toggleSection('language')} className="h-8 w-8">
            {expandedSections.language ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
        </CardHeader>
        {expandedSections.language && (
          <CardContent>
            <div className="max-w-xs">
              <Label htmlFor="locale">{t('settings.locale.label')}</Label>
              <Select value={locale} onValueChange={(value) => setLocale(value as typeof locale)}>
                <SelectTrigger id="locale">
                  <SelectValue placeholder={t('settings.locale.label')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="en">{t('settings.locale.en')}</SelectItem>
                  <SelectItem value="id">{t('settings.locale.id')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        )}
      </Card>

      {/* Application Answers Section */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-sky-100 dark:bg-sky-900/30">
              <ClipboardList className="h-5 w-5 text-sky-600 dark:text-sky-400" />
            </div>
            <div>
              <CardTitle>{t('settings.answers.title')}</CardTitle>
              <CardDescription>{t('settings.answers.description')}</CardDescription>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={() => toggleSection('answers')} className="h-8 w-8">
            {expandedSections.answers ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
        </CardHeader>
        {expandedSections.answers && (
          <CardContent className="space-y-4">
            {answersLoading || !answerForm ? (
              <div className="h-24 animate-pulse rounded-lg border" />
            ) : (
              <>
                <AnswersFields value={answerForm} onChange={setAnswerForm} idPrefix="settings" />

                <Button
                  onClick={() => saveAnswersMutation.mutate(answerForm)}
                  disabled={saveAnswersMutation.isPending}
                >
                  {saveAnswersMutation.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      {t('common.saving')}
                    </>
                  ) : (
                    <>
                      <Save className="mr-2 h-4 w-4" />
                      {t('settings.answers.save')}
                    </>
                  )}
                </Button>
              </>
            )}
          </CardContent>
        )}
      </Card>

      {/* Answer Bank Section */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-violet-100 dark:bg-violet-900/30">
              <BookOpen className="h-5 w-5 text-violet-600 dark:text-violet-400" />
            </div>
            <div>
              <CardTitle>{t('settings.bank.title')}</CardTitle>
              <CardDescription>{t('settings.bank.description')}</CardDescription>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={() => toggleSection('bank')} className="h-8 w-8">
            {expandedSections.bank ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
        </CardHeader>
        {expandedSections.bank && (
          <CardContent className="space-y-4">
            <p className="text-xs text-muted-foreground">{t('settings.bank.hint')}</p>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Label htmlFor="bank-question">{t('settings.bank.question')}</Label>
                <Input
                  id="bank-question"
                  placeholder={t('settings.bank.questionPlaceholder')}
                  value={bankQuestion}
                  onChange={(e) => setBankQuestion(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="bank-answer">{t('settings.bank.answer')}</Label>
                <Input
                  id="bank-answer"
                  placeholder={t('settings.bank.answerPlaceholder')}
                  value={bankAnswer}
                  onChange={(e) => setBankAnswer(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="bank-scope">{t('settings.bank.scope')}</Label>
                <Select value={bankScope} onValueChange={(value) => setBankScope(value as 'generic' | 'company')}>
                  <SelectTrigger id="bank-scope">
                    <SelectValue placeholder={t('settings.bank.scope')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="generic">{t('settings.bank.everywhere')}</SelectItem>
                    <SelectItem value="company">{t('settings.bank.oneCompany')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {bankScope === 'company' && (
                <div className="sm:col-span-2">
                  <Label htmlFor="bank-company">{t('settings.bank.company')}</Label>
                  <Input
                    id="bank-company"
                    placeholder={t('settings.bank.companyPlaceholder')}
                    value={bankCompany}
                    onChange={(e) => setBankCompany(e.target.value)}
                  />
                </div>
              )}
            </div>

            <Button
              onClick={() => saveBankEntry.mutate()}
              disabled={!bankQuestion.trim() || !bankAnswer.trim() || saveBankEntry.isPending}
            >
              {saveBankEntry.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Plus className="mr-2 h-4 w-4" />
              )}
              {t('settings.bank.add')}
            </Button>

            <Separator />

            {bankLoading ? (
              <div className="h-16 animate-pulse rounded-lg border" />
            ) : bankEntries.length === 0 ? (
              <p className="text-muted-foreground">{t('settings.bank.empty')}</p>
            ) : (
              <div className="space-y-2">
                {bankEntries.map((entry) => (
                  <div key={entry.id} className="flex items-start justify-between gap-3 rounded-lg border p-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{entry.question}</p>
                      <p className="text-sm text-muted-foreground">{entry.answer}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <Badge variant="outline">
                          {entry.scope === 'company' ? entry.company : t('settings.bank.everywhere')}
                        </Badge>
                        <span>{t('settings.bank.used', { count: entry.useCount })}</span>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('settings.bank.remove', { question: entry.question })}
                      title={t('settings.bank.remove', { question: entry.question })}
                      onClick={() => removeBankEntry.mutate(entry.id)}
                      disabled={removeBankEntry.isPending}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        )}
      </Card>

      {/* API Session Section */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-indigo-100 dark:bg-indigo-900/30">
              <KeyRound className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            </div>
            <div>
              <CardTitle>{t('settings.session.title')}</CardTitle>
              <CardDescription>
                {session?.data.authenticated
                  ? t('settings.session.signedIn')
                  : t('settings.session.signInPrompt')}
              </CardDescription>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={() => toggleSection('session')} className="h-8 w-8">
            {expandedSections.session ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
        </CardHeader>
        {expandedSections.session && (
          <CardContent className="space-y-3">
            {session?.data.authenticated ? (
              <Button
                variant="outline"
                onClick={() => logoutMutation.mutate()}
                disabled={logoutMutation.isPending}
              >
                <LogOut className="mr-2 h-4 w-4" />
                {t('settings.session.signOut')}
              </Button>
            ) : (
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-[16rem] flex-1">
                  <Label htmlFor="api-token">{t('settings.session.token')}</Label>
                  <Input
                    id="api-token"
                    type="password"
                    placeholder={t('settings.session.tokenPlaceholder')}
                    value={apiToken}
                    onChange={(e) => setApiToken(e.target.value)}
                  />
                </div>
                <Button
                  onClick={() => loginMutation.mutate(apiToken)}
                  disabled={loginMutation.isPending || !apiToken.trim()}
                >
                  {loginMutation.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      {t('settings.session.signingIn')}
                    </>
                  ) : (
                    <>
                      <KeyRound className="mr-2 h-4 w-4" />
                      {t('settings.session.signIn')}
                    </>
                  )}
                </Button>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              {t('settings.session.hint')}
            </p>
          </CardContent>
        )}
      </Card>

      {/* Ingest Section */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-purple-100 dark:bg-purple-900/30">
              <TestTube className="h-5 w-5 text-purple-600 dark:text-purple-400" />
            </div>
            <div>
              <CardTitle>{t('settings.ingest.title')}</CardTitle>
              <CardDescription>{t('settings.ingest.description')}</CardDescription>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={() => toggleSection('ingest')} className="h-8 w-8">
            {expandedSections.ingest ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
        </CardHeader>
        {expandedSections.ingest && (
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="keywords">{t('settings.ingest.keywords')}</Label>
                <Input
                  id="keywords"
                  placeholder={t('settings.ingest.keywordsPlaceholder')}
                  value={ingestKeywords}
                  onChange={(e) => setIngestKeywords(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="location">{t('settings.ingest.location')}</Label>
                <Input
                  id="location"
                  list="popular-locations"
                  placeholder={t('settings.ingest.locationPlaceholder')}
                  value={ingestLocation}
                  onChange={(e) => setIngestLocation(e.target.value)}
                />
                <datalist id="popular-locations">
                  {POPULAR_LOCATIONS.map((loc) => (
                    <option key={loc.value} value={loc.value}>
                      {loc.label}
                    </option>
                  ))}
                </datalist>
              </div>
              <div>
                <Label htmlFor="limit">{t('settings.ingest.limit')}</Label>
                <Input
                  id="limit"
                  type="number"
                  min="1"
                  max="500"
                  value={ingestLimit}
                  onChange={(e) => setIngestLimit(Number(e.target.value))}
                />
              </div>
            </div>
            <Button
              onClick={() => ingestMutation.mutate({
                keywords: ingestKeywords.split(',').map(k => k.trim()).filter(Boolean),
                location: ingestLocation || undefined,
                limit: ingestLimit,
                concurrency: 3,
                dryRun: false,
              })}
              disabled={ingestMutation.isPending}
            >
              {ingestMutation.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {t('settings.ingest.ingesting')}
                </>
              ) : (
                <>
                  <Save className="mr-2 h-4 w-4" />
                  {t('settings.ingest.run')}
                </>
              )}
            </Button>
            {ingestMutation.isSuccess && ingestSummary && (
              <div className="text-sm text-green-600 dark:text-green-400">
                {ingestSummary}
              </div>
            )}
          </CardContent>
        )}
      </Card>

      {/* Database Section */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-orange-100 dark:bg-orange-900/30">
              <HardDrive className="h-5 w-5 text-orange-600 dark:text-orange-400" />
            </div>
            <div>
              <CardTitle>{t('settings.db.title')}</CardTitle>
              <CardDescription>{t('settings.db.description')}</CardDescription>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={() => toggleSection('database')} className="h-8 w-8">
            {expandedSections.database ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
        </CardHeader>
        {expandedSections.database && (
          <CardContent>
            <div className="grid gap-4 sm:grid-cols-2 text-sm">
              <div className="p-3 rounded-lg border bg-muted/50">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Database className="h-4 w-4" />
                  <span>{t('settings.db.postgres')}</span>
                </div>
                <div className="mt-1 font-mono">pgvector/pgvector:pg17</div>
                <div className="mt-1 text-xs text-muted-foreground">{t('settings.db.postgresPorts')}</div>
              </div>
              <div className="p-3 rounded-lg border bg-muted/50">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Server className="h-4 w-4" />
                  <span>{t('settings.db.redis')}</span>
                </div>
                <div className="mt-1 font-mono">redis:7-alpine</div>
                <div className="mt-1 text-xs text-muted-foreground">{t('settings.db.redisPort')}</div>
              </div>
              <div className="p-3 rounded-lg border bg-muted/50">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <HardDrive className="h-4 w-4" />
                  <span>{t('settings.db.volume')}</span>
                </div>
                <div className="mt-1 font-mono">pgdata (persistent)</div>
                <div className="mt-1 text-xs text-muted-foreground">{t('settings.db.volumeKind')}</div>
              </div>
            </div>
            <Separator className="my-4" />
            <div className="text-sm text-muted-foreground space-y-1">
              <p>
                <strong>DATABASE_URL</strong> {t('settings.db.env')}:{' '}
                <code className="font-mono">postgres://postgres:***@db:5432/jobhooker</code>
              </p>
              <p>
                <strong>REDIS_URL</strong> {t('settings.db.env')}:{' '}
                <code className="font-mono">redis://redis:6379</code>
              </p>
            </div>
          </CardContent>
        )}
      </Card>

      {/* Quick Actions */}
      <Card>
        <CardHeader>
          <CardTitle>{t('settings.quick.title')}</CardTitle>
          <CardDescription>{t('settings.quick.description')}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-4">
          <Button variant="outline" onClick={() => refetchHealth()} disabled={healthLoading}>
            <RefreshCw className={cn('mr-2 h-4 w-4', healthLoading && 'animate-spin')} />
            {t('settings.quick.refreshHealth')}
          </Button>
          <Button variant="outline" onClick={() => refetchSources()} disabled={sourcesLoading}>
            <RefreshCw className={cn('mr-2 h-4 w-4', sourcesLoading && 'animate-spin')} />
            {t('settings.quick.refreshSources')}
          </Button>
          <Button variant="outline" onClick={() => queryClient.invalidateQueries()}>
            <RefreshCw className="mr-2 h-4 w-4" />
            {t('settings.quick.invalidateAll')}
          </Button>
          <Button variant="outline" onClick={startTour} data-tour="settings-tour">
            <Compass className="mr-2 h-4 w-4" />
            {t('settings.quick.startTour')}
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
