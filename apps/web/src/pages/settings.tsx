import { useEffect, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { answersApi, healthApi, ingestApi, sessionApi, settingsApi, sourcesApi } from '@/api'
import { cn } from '@/lib/utils'
import type { ApplicationAnswers } from '@/types/api'
import { Loader2, Database, Server, Cpu, HardDrive, RefreshCw, Save, TestTube, CheckCircle, AlertCircle, ChevronDown, ChevronUp, Settings2, KeyRound, LogOut, ClipboardList, Compass } from 'lucide-react'
import { toast } from '@/hooks/use-toast'
import { formatDistanceToNow } from 'date-fns'
import { POPULAR_LOCATIONS } from '@/lib/locations'
import { useTour } from '@/components/tour/tour-provider'

export function Settings() {
  const queryClient = useQueryClient()
  const { start: startTour } = useTour()
  const [ingestKeywords, setIngestKeywords] = useState('')
  const [ingestLocation, setIngestLocation] = useState('')
  const [ingestLimit, setIngestLimit] = useState(100)
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    health: true,
    sources: true,
    preferences: true,
    answers: true,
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
      toast({ title: 'Application answers saved' })
    },
    onError: (err) => {
      toast({
        title: 'Failed to save answers',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      })
    },
  })

  const { data: settings, isLoading: settingsLoading } = useQuery({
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
        title: 'Settings saved',
        description: result.data.updatedAt
          ? `Stored at ${new Date(result.data.updatedAt).toLocaleString()}`
          : 'Stored',
      })
    },
    onError: (err) => {
      toast({
        title: 'Failed to save settings',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      })
    },
  })

  const loginMutation = useMutation({
    mutationFn: (token: string) => sessionApi.login(token),
    onSuccess: () => {
      setApiToken('')
      queryClient.invalidateQueries({ queryKey: ['session'] })
      toast({ title: 'Signed in', description: 'The session cookie is stored in your browser' })
    },
    onError: (err) => {
      toast({
        title: 'Sign in failed',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      })
    },
  })

  const logoutMutation = useMutation({
    mutationFn: () => sessionApi.logout(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['session'] })
      toast({ title: 'Signed out' })
    },
  })

  const ingestMutation = useMutation({
    mutationFn: (data: { keywords?: string[]; location?: string; limit?: number; concurrency?: number; dryRun?: boolean }) =>
      ingestApi.run(data),
    onSuccess: (result) => {
      if ('queued' in result.data) {
        toast({ title: 'Ingest queued', description: `Job ${result.data.jobId} queued for a worker` })
      } else {
        toast({ title: 'Ingest completed', description: `Inserted: ${result.data.inserted}, Updated: ${result.data.updated}, Records: ${result.data.records}` })
      }
      queryClient.invalidateQueries({ queryKey: ['sources'] })
    },
    onError: (err) => {
      toast({ title: 'Ingest failed', description: err instanceof Error ? err.message : 'Unknown error', variant: 'destructive' })
    },
  })

  const ingestResult = ingestMutation.data?.data
  const ingestSummary = !ingestResult
    ? null
    : 'queued' in ingestResult
      ? `Queued as worker job ${ingestResult.jobId}`
      : `Completed: ${ingestResult.inserted} inserted, ${ingestResult.updated} updated, ${ingestResult.records} total records`

  const toggleSection = (section: string) => {
    setExpandedSections(prev => ({ ...prev, [section]: !prev[section] }))
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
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
              <CardTitle>System Health</CardTitle>
              <CardDescription>API service status and version</CardDescription>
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
                  <span>Service</span>
                </div>
                <div className={cn('text-2xl font-bold mt-1', health?.ok ? 'text-green-600' : 'text-red-600')}>
                  {health?.ok ? 'Healthy' : 'Down'}
                </div>
              </div>
              <div className="p-4 rounded-lg border">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Database className="h-4 w-4" />
                  <span>Version</span>
                </div>
                <div className="text-2xl font-bold mt-1 font-mono text-sm">{health?.version || '—'}</div>
              </div>
              <div className="p-4 rounded-lg border">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <RefreshCw className="h-4 w-4" />
                  <span>Last Check</span>
                </div>
                <div className="text-2xl font-bold mt-1 text-sm">Just now</div>
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={() => refetchHealth()} disabled={healthLoading} className="mt-4">
              <RefreshCw className={cn('mr-2 h-4 w-4', healthLoading && 'animate-spin')} />
              Refresh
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
              <CardTitle>Job Sources</CardTitle>
              <CardDescription>Connector health and last run status</CardDescription>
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
                        source.lastStatus === 'success' ? 'bg-green-500' :
                        source.lastStatus === 'degraded' ? 'bg-yellow-500' :
                        source.lastStatus === 'failed' ? 'bg-red-500' : 'bg-gray-400'
                      )} />
                      <span className="font-medium capitalize">{source.source}</span>
                    </div>
                    <div className="flex items-center gap-4 text-sm text-muted-foreground">
                      <span className={cn('capitalize', 
                        source.lastStatus === 'success' ? 'text-green-600' :
                        source.lastStatus === 'degraded' ? 'text-yellow-600' :
                        source.lastStatus === 'failed' ? 'text-red-600' : 'text-gray-600'
                      )}>
                        {source.lastStatus}
                      </span>
                      <span>Records: {source.records}</span>
                      <span>Runs 7d: {source.runs7d}</span>
                      <span>Failures 7d: {source.failures7d}</span>
                      <span>{source.lastRunAt ? formatDistanceToNow(new Date(source.lastRunAt), { addSuffix: true }) : 'Never'}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground">No source data available</p>
            )}
            <Button variant="outline" size="sm" onClick={() => refetchSources()} disabled={sourcesLoading} className="mt-4">
              <RefreshCw className={cn('mr-2 h-4 w-4', sourcesLoading && 'animate-spin')} />
              Refresh
            </Button>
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
              <CardTitle>Preferences</CardTitle>
              <CardDescription>Default search filters, LLM model, and alert webhook</CardDescription>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={() => toggleSection('preferences')} className="h-8 w-8">
            {expandedSections.preferences ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
        </CardHeader>
        {expandedSections.preferences && (
          <CardContent className="space-y-4">
            {settingsLoading ? (
              <div className="h-20 animate-pulse rounded-lg border" />
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="default-keywords">Default keywords (comma-separated)</Label>
                    <Input
                      id="default-keywords"
                      placeholder="backend engineer, remote, senior"
                      value={defaultKeywords}
                      onChange={(e) => setDefaultKeywords(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="default-location">Default location</Label>
                    <Input
                      id="default-location"
                      list="popular-locations"
                      placeholder="Jakarta, Riyadh, Dubai..."
                      value={defaultLocation}
                      onChange={(e) => setDefaultLocation(e.target.value)}
                    />
                  </div>
                  <div className="flex items-center gap-2 sm:col-span-2">
                    <input
                      id="default-remote"
                      type="checkbox"
                      className="h-4 w-4 rounded border-input"
                      checked={defaultRemote}
                      onChange={(e) => setDefaultRemote(e.target.checked)}
                    />
                    <Label htmlFor="default-remote">Remote only by default</Label>
                  </div>
                </div>

                <Separator />

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="llm-provider">LLM provider</Label>
                    <Input
                      id="llm-provider"
                      placeholder="nvidia, openrouter, openai, ollama"
                      value={llmProvider}
                      onChange={(e) => setLlmProvider(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="llm-model">LLM model</Label>
                    <Input
                      id="llm-model"
                      placeholder="nvidia/nemotron-3-ultra-550b-a55b"
                      value={llmModel}
                      onChange={(e) => setLlmModel(e.target.value)}
                    />
                    <p className="mt-1 text-xs text-muted-foreground">
                      The API key stays in the server environment and is never sent to the browser.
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
                      <span className="font-medium">Allow sending CV content to the LLM provider</span>
                      <span className="mt-1 block text-xs text-muted-foreground">
                        Tailoring sends your CV bullets to a third-party model provider (for example NVIDIA or
                        OpenRouter) so the wording can be improved. Without this permission the deterministic
                        path is used and nothing leaves your machine.
                      </span>
                    </span>
                  </label>
                </div>

                <Separator />

                <div>
                  <Label htmlFor="alert-webhook">Alert webhook</Label>
                  <Input
                    id="alert-webhook"
                    type="password"
                    placeholder={settings?.data.hasAlertWebhook ? 'Stored (write-only) — type a new URL to replace it' : 'https://hooks.example.com/...'}
                    value={alertWebhook}
                    onChange={(e) => setAlertWebhook(e.target.value)}
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    Write-only: the API stores the URL but never returns it to the browser.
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
                        Saving...
                      </>
                    ) : (
                      <>
                        <Save className="mr-2 h-4 w-4" />
                        Save Preferences
                      </>
                    )}
                  </Button>
                  {settings?.data.hasAlertWebhook && (
                    <Button
                      variant="outline"
                      onClick={() => saveSettingsMutation.mutate({ clearAlertWebhook: true })}
                      disabled={saveSettingsMutation.isPending}
                    >
                      Clear webhook
                    </Button>
                  )}
                </div>
              </>
            )}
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
              <CardTitle>Application Answers</CardTitle>
              <CardDescription>Answers for ATS form questions the CV cannot answer</CardDescription>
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
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="work-authorization">Work authorization</Label>
                    <Select
                      value={answerForm.workAuthorization}
                      onValueChange={(value) =>
                        setAnswerForm({ ...answerForm, workAuthorization: value as ApplicationAnswers['workAuthorization'] })
                      }
                    >
                      <SelectTrigger id="work-authorization">
                        <SelectValue placeholder="Select" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="unknown">Unknown / not answered</SelectItem>
                        <SelectItem value="authorized">Authorized to work</SelectItem>
                        <SelectItem value="sponsorship">Need sponsorship</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="remote-preference">Work setup preference</Label>
                    <Select
                      value={answerForm.remotePreference}
                      onValueChange={(value) =>
                        setAnswerForm({ ...answerForm, remotePreference: value as ApplicationAnswers['remotePreference'] })
                      }
                    >
                      <SelectTrigger id="remote-preference">
                        <SelectValue placeholder="Select" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="any">Any</SelectItem>
                        <SelectItem value="remote">Remote</SelectItem>
                        <SelectItem value="hybrid">Hybrid</SelectItem>
                        <SelectItem value="onsite">On-site</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="notice-period">Notice period (days)</Label>
                    <Input
                      id="notice-period"
                      type="number"
                      min="0"
                      max="365"
                      placeholder="30"
                      value={answerForm.noticePeriodDays ?? ''}
                      onChange={(e) =>
                        setAnswerForm({
                          ...answerForm,
                          noticePeriodDays: e.target.value === '' ? null : Number(e.target.value),
                        })
                      }
                    />
                  </div>
                  <div>
                    <Label htmlFor="available-from">Available from</Label>
                    <Input
                      id="available-from"
                      type="date"
                      value={answerForm.availableFrom}
                      onChange={(e) => setAnswerForm({ ...answerForm, availableFrom: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="salary-expectation">Salary expectation</Label>
                    <Input
                      id="salary-expectation"
                      placeholder="e.g. 30-40 juta"
                      value={answerForm.salaryExpectation}
                      onChange={(e) => setAnswerForm({ ...answerForm, salaryExpectation: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="salary-currency">Currency</Label>
                    <Input
                      id="salary-currency"
                      placeholder="IDR"
                      value={answerForm.salaryCurrency}
                      onChange={(e) => setAnswerForm({ ...answerForm, salaryCurrency: e.target.value })}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-input"
                      checked={answerForm.willingToSponsor === true}
                      onChange={(e) =>
                        setAnswerForm({ ...answerForm, willingToSponsor: e.target.checked ? true : null })
                      }
                    />
                    <span className="text-sm">Willing to use visa sponsorship</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-input"
                      checked={answerForm.willingToRelocate === true}
                      onChange={(e) =>
                        setAnswerForm({ ...answerForm, willingToRelocate: e.target.checked ? true : null })
                      }
                    />
                    <span className="text-sm">Willing to relocate</span>
                  </label>
                </div>

                <div>
                  <Label htmlFor="additional-notes">Additional notes</Label>
                  <textarea
                    id="additional-notes"
                    rows={3}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    placeholder="Anything the form may ask for (referral source, portfolio, ...)"
                    value={answerForm.additionalNotes}
                    onChange={(e) => setAnswerForm({ ...answerForm, additionalNotes: e.target.value })}
                  />
                </div>

                <p className="text-xs text-muted-foreground">
                  Empty answers are left empty on purpose: autofill never guesses.
                </p>

                <Button
                  onClick={() => saveAnswersMutation.mutate(answerForm)}
                  disabled={saveAnswersMutation.isPending}
                >
                  {saveAnswersMutation.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save className="mr-2 h-4 w-4" />
                      Save Answers
                    </>
                  )}
                </Button>
              </>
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
              <CardTitle>API Session</CardTitle>
              <CardDescription>
                {session?.data.authenticated
                  ? 'Signed in with a session cookie'
                  : 'Sign in to allow write operations from this browser'}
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
                Sign out
              </Button>
            ) : (
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-[16rem] flex-1">
                  <Label htmlFor="api-token">API token</Label>
                  <Input
                    id="api-token"
                    type="password"
                    placeholder="Paste the API_TOKEN value"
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
                      Signing in...
                    </>
                  ) : (
                    <>
                      <KeyRound className="mr-2 h-4 w-4" />
                      Sign in
                    </>
                  )}
                </Button>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              The token is exchanged for an HttpOnly cookie and is never stored in the browser.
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
              <CardTitle>Job Ingestion</CardTitle>
              <CardDescription>Trigger manual job ingestion from all sources</CardDescription>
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
                <Label htmlFor="keywords">Keywords (comma-separated)</Label>
                <Input
                  id="keywords"
                  placeholder="backend engineer, remote, senior"
                  value={ingestKeywords}
                  onChange={(e) => setIngestKeywords(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="location">Location</Label>
                <Input
                  id="location"
                  list="popular-locations"
                  placeholder="Jakarta, Riyadh, Dubai, Sydney..."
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
                <Label htmlFor="limit">Limit per source</Label>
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
                  Ingesting...
                </>
              ) : (
                <>
                  <Save className="mr-2 h-4 w-4" />
                  Run Ingestion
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
              <CardTitle>Database</CardTitle>
              <CardDescription>PostgreSQL + pgvector connection info</CardDescription>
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
                  <span>PostgreSQL + pgvector</span>
                </div>
                <div className="mt-1 font-mono">pgvector/pgvector:pg17</div>
                <div className="mt-1 text-xs text-muted-foreground">Port: 5432 (internal), 5433 (host)</div>
              </div>
              <div className="p-3 rounded-lg border bg-muted/50">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Server className="h-4 w-4" />
                  <span>Redis</span>
                </div>
                <div className="mt-1 font-mono">redis:7-alpine</div>
                <div className="mt-1 text-xs text-muted-foreground">Port: 6379</div>
              </div>
              <div className="p-3 rounded-lg border bg-muted/50">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <HardDrive className="h-4 w-4" />
                  <span>Volume</span>
                </div>
                <div className="mt-1 font-mono">pgdata (persistent)</div>
                <div className="mt-1 text-xs text-muted-foreground">Docker volume</div>
              </div>
            </div>
            <Separator className="my-4" />
            <div className="text-sm text-muted-foreground space-y-1">
              <p><strong>DATABASE_URL</strong> (from env): <code className="font-mono">postgres://postgres:***@db:5432/jobhooker</code></p>
              <p><strong>REDIS_URL</strong> (from env): <code className="font-mono">redis://redis:6379</code></p>
            </div>
          </CardContent>
        )}
      </Card>

      {/* Quick Actions */}
      <Card>
        <CardHeader>
          <CardTitle>Quick Actions</CardTitle>
          <CardDescription>Common administrative tasks</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-4">
          <Button variant="outline" onClick={() => refetchHealth()} disabled={healthLoading}>
            <RefreshCw className={cn('mr-2 h-4 w-4', healthLoading && 'animate-spin')} />
            Refresh Health
          </Button>
          <Button variant="outline" onClick={() => refetchSources()} disabled={sourcesLoading}>
            <RefreshCw className={cn('mr-2 h-4 w-4', sourcesLoading && 'animate-spin')} />
            Refresh Sources
          </Button>
          <Button variant="outline" onClick={() => queryClient.invalidateQueries()}>
            <RefreshCw className="mr-2 h-4 w-4" />
            Invalidate All Cache
          </Button>
          <Button variant="outline" onClick={startTour} data-tour="settings-tour">
            <Compass className="mr-2 h-4 w-4" />
            Start the tour
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}