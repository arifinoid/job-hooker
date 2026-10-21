import { useEffect, useRef, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Badge } from '@/components/ui/badge'
import { cvApi, healthApi, ingestApi, sourcesApi } from '@/api'
import { cn } from '@/lib/utils'
import { Loader2, Database, Server, Cpu, HardDrive, RefreshCw, Save, TestTube, CheckCircle, AlertCircle, ChevronDown, ChevronUp, FileText, Upload, History } from 'lucide-react'
import { toast } from '@/hooks/use-toast'
import { formatDistanceToNow } from 'date-fns'
import { POPULAR_LOCATIONS } from '@/lib/locations'

export function Settings() {
  const queryClient = useQueryClient()
  const [ingestKeywords, setIngestKeywords] = useState('')
  const [ingestLocation, setIngestLocation] = useState('')
  const [ingestLimit, setIngestLimit] = useState(100)
  const [cvFile, setCvFile] = useState<File | null>(null)
  const [cvEdit, setCvEdit] = useState({ name: '', email: '', summary: '', skills: '' })
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    health: true,
    sources: true,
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

  const { data: cvData, isLoading: cvLoading, refetch: refetchCv } = useQuery({
    queryKey: ['cv', 'current'],
    queryFn: cvApi.current,
  })

  const { data: cvDetail } = useQuery({
    queryKey: ['cv', 'detail'],
    queryFn: cvApi.detail,
  })

  const { data: cvVersions } = useQuery({
    queryKey: ['cv', 'versions'],
    queryFn: cvApi.versions,
  })

  useEffect(() => {
    const detail = cvDetail?.data?.data
    if (!detail) return
    setCvEdit({
      name: detail.contact.name ?? '',
      email: detail.contact.email ?? '',
      summary: detail.summary ?? '',
      skills: detail.skills.join(', '),
    })
  }, [cvDetail?.data?.id])

  const cvUploadMutation = useMutation({
    mutationFn: cvApi.upload,
    onSuccess: (result) => {
      toast({
        title: 'Master CV tersimpan',
        description: `v${result.data.version} · ${result.data.experience} pengalaman · ${result.data.facts} fakta`,
      })
      setCvFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      queryClient.invalidateQueries({ queryKey: ['cv'] })
      refetchCv()
    },
    onError: (err) => {
      toast({
        title: 'Gagal parse CV',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      })
    },
  })

  const cvEditMutation = useMutation({
    mutationFn: () =>
      cvApi.update({
        contact: {
          name: cvEdit.name.trim(),
          email: cvEdit.email.trim(),
        },
        summary: cvEdit.summary.trim(),
        skills: cvEdit.skills.split(',').map((skill) => skill.trim()).filter(Boolean),
      }),
    onSuccess: (result) => {
      toast({
        title: `Master CV v${result.data.version} tersimpan`,
        description: `${result.data.facts} fakta dihitung ulang. Versi lama tetap tersedia.`,
      })
      queryClient.invalidateQueries({ queryKey: ['cv'] })
    },
    onError: (err) => {
      toast({
        title: 'Gagal menyimpan CV',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      })
    },
  })

  const cvActivateMutation = useMutation({
    mutationFn: (id: string) => cvApi.activate(id),
    onSuccess: (result) => {
      toast({
        title: `Master CV v${result.data.version} aktif`,
        description: 'Versi lama dijadikan current tanpa membuat versi baru.',
      })
      queryClient.invalidateQueries({ queryKey: ['cv'] })
    },
    onError: (err) => {
      toast({
        title: 'Gagal mengaktifkan versi',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      })
    },
  })

  const ingestMutation = useMutation({
    mutationFn: (data: { keywords?: string[]; location?: string; limit?: number; concurrency?: number; dryRun?: boolean }) =>
      ingestApi.run(data),
    onSuccess: (result) => {
      if ('queued' in result.data) {
        toast({ title: 'Ingest queued', description: `Job ${result.data.jobId} masuk antrean worker` })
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

      {/* Master CV Section */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-indigo-100 dark:bg-indigo-900/30">
              <FileText className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            </div>
            <div>
              <CardTitle>Master CV</CardTitle>
              <CardDescription>Upload PDF/DOCX/JSON untuk dipakai saat tailoring</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {cvLoading ? (
            <div className="h-5 w-48 animate-pulse rounded bg-muted" />
          ) : cvData?.data ? (
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-lg border p-3">
                <div className="text-xs text-muted-foreground">Version</div>
                <div className="font-semibold">v{cvData.data.version}</div>
              </div>
              <div className="rounded-lg border p-3">
                <div className="text-xs text-muted-foreground">Nama</div>
                <div className="truncate font-semibold">{cvData.data.name || '—'}</div>
              </div>
              <div className="rounded-lg border p-3">
                <div className="text-xs text-muted-foreground">Pengalaman</div>
                <div className="font-semibold">{cvData.data.experience}</div>
              </div>
              <div className="rounded-lg border p-3">
                <div className="text-xs text-muted-foreground">Fakta atomik</div>
                <div className="font-semibold">{cvData.data.facts}</div>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
              Belum ada master CV. Upload dulu sebelum menjalankan Tailor CV.
            </div>
          )}

          {cvDetail?.data && (
            <div className="space-y-3 rounded-lg border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-medium">Edit master CV</div>
                  <div className="text-xs text-muted-foreground">
                    Setiap simpan membuat versi baru; fakta atomik dihitung ulang.
                  </div>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="cv-name">Nama</Label>
                  <Input
                    id="cv-name"
                    value={cvEdit.name}
                    onChange={(e) => setCvEdit((prev) => ({ ...prev, name: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cv-email">Email</Label>
                  <Input
                    id="cv-email"
                    type="email"
                    value={cvEdit.email}
                    onChange={(e) => setCvEdit((prev) => ({ ...prev, email: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="cv-summary">Ringkasan</Label>
                  <Input
                    id="cv-summary"
                    value={cvEdit.summary}
                    onChange={(e) => setCvEdit((prev) => ({ ...prev, summary: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="cv-skills">Skill (pisahkan dengan koma)</Label>
                  <Input
                    id="cv-skills"
                    value={cvEdit.skills}
                    onChange={(e) => setCvEdit((prev) => ({ ...prev, skills: e.target.value }))}
                  />
                </div>
              </div>
              <Button
                size="sm"
                onClick={() => cvEditMutation.mutate()}
                disabled={!cvEdit.name.trim() || cvEditMutation.isPending}
              >
                {cvEditMutation.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Save className="mr-2 h-4 w-4" />
                )}
                Simpan sebagai versi baru
              </Button>
            </div>
          )}

          {cvVersions && cvVersions.data.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-sm font-medium">
                <History className="h-4 w-4" />
                Riwayat versi
              </div>
              {cvVersions.data.map((version) => (
                <div
                  key={version.id}
                  className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">v{version.version}</span>
                      {version.isCurrent && <Badge variant="secondary">current</Badge>}
                      <span className="text-xs text-muted-foreground">
                        {version.sourceKind}/{version.sourcePath ?? '-'}
                      </span>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {formatDistanceToNow(new Date(version.createdAt), { addSuffix: true })} ·{' '}
                      {version.facts} fakta
                    </div>
                  </div>
                  {!version.isCurrent && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => cvActivateMutation.mutate(version.id)}
                      disabled={cvActivateMutation.isPending}
                    >
                      Jadikan current
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.json,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/json,text/plain"
              onChange={(e) => setCvFile(e.target.files?.[0] ?? null)}
            />
            <Button
              onClick={() => cvFile && cvUploadMutation.mutate(cvFile)}
              disabled={!cvFile || cvUploadMutation.isPending}
            >
              {cvUploadMutation.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Upload className="mr-2 h-4 w-4" />
              )}
              Upload & Parse
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Format: PDF/DOCX/JSON/TXT, maksimal 10 MB. Upload baru membuat versi master CV baru.
          </p>
        </CardContent>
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
        </CardContent>
      </Card>
    </div>
  )
}