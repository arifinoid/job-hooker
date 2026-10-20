import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { jobsApi, applicationsApi } from '@/api'
import { Loader2, Briefcase, MapPin, Globe, Search, ChevronDown, ChevronUp, ExternalLink } from 'lucide-react'
import { toast } from '@/hooks/use-toast'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import type { TailorResponse } from '@/types/api'

export function Jobs() {
  const [query, setQuery] = useState('')
  const [seniority, setSeniority] = useState('')
  const [remote, setRemote] = useState(false)
  const [location, setLocation] = useState('')
  const [limit] = useState(20)
  const [expandedJobs, setExpandedJobs] = useState<Record<string, boolean>>({})
  const [tailorResults, setTailorResults] = useState<Record<string, TailorResponse>>({})

  const debouncedQuery = useDebouncedValue(query, 400)
  const shouldFetch = !!debouncedQuery || !!seniority || !!remote || !!location

  const { data: jobsData, isLoading, error, refetch } = useQuery({
    queryKey: ['jobs', 'search', { query: debouncedQuery, seniority, remote, location, limit }],
    queryFn: () =>
      jobsApi.search({
        query: debouncedQuery,
        seniority: seniority || undefined,
        remote: remote || undefined,
        location: location || undefined,
        limit,
      }),
    enabled: shouldFetch,
  })

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    refetch()
  }

  const toggleExpand = (jobId: string) => {
    setExpandedJobs(prev => ({ ...prev, [jobId]: !prev[jobId] }))
  }

  const handleTailor = async (jobId: string) => {
    try {
      const result = await jobsApi.tailor({ jobId, deterministicOnly: true })
      if ('queued' in result.data) {
        toast({ title: 'Tailoring queued', description: `Job ${result.data.jobId} masuk antrean worker` })
      } else {
        setTailorResults((prev) => ({ ...prev, [jobId]: result.data as TailorResponse }))
        toast({ title: 'CV tailored', description: `Variant ${result.data.variantId.slice(0, 8)}... created` })
      }
    } catch (err) {
      toast({ title: 'Error', description: err instanceof Error ? err.message : 'Failed to tailor', variant: 'destructive' })
    }
  }

  const handleApply = async (jobId: string, url?: string | null) => {
    try {
      if (url) window.open(url, '_blank', 'noopener,noreferrer')
      await applicationsApi.create({ jobId, channel: 'url' })
      toast({ title: 'Applied', description: 'Application created' })
    } catch (err) {
      toast({ title: 'Error', description: err instanceof Error ? err.message : 'Failed to apply', variant: 'destructive' })
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight">Jobs</h1>
      </div>

      <Card className="overflow-hidden">
        <CardHeader>
          <CardTitle>Search & Filter</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSearch} className="space-y-4 sm:grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="sm:col-span-2 lg:col-span-2">
              <label htmlFor="query" className="sr-only">Search query</label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="query"
                  placeholder="Search jobs... (e.g. backend engineer, remote, senior)"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="pl-10"
                />
              </div>
            </div>
            <div>
              <Select value={seniority} onValueChange={setSeniority}>
                <SelectTrigger>
                  <SelectValue placeholder="Seniority" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">All</SelectItem>
                  <SelectItem value="junior">Junior</SelectItem>
                  <SelectItem value="mid">Mid</SelectItem>
                  <SelectItem value="senior">Senior</SelectItem>
                  <SelectItem value="lead">Lead</SelectItem>
                  <SelectItem value="principal">Principal</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Select value={location} onValueChange={setLocation}>
                <SelectTrigger>
                  <SelectValue placeholder="Location" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">All</SelectItem>
                  <SelectItem value="remote">Remote</SelectItem>
                  <SelectItem value="san francisco">San Francisco</SelectItem>
                  <SelectItem value="new york">New York</SelectItem>
                  <SelectItem value="london">London</SelectItem>
                  <SelectItem value="berlin">Berlin</SelectItem>
                  <SelectItem value="singapore">Singapore</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-end gap-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={remote}
                  onChange={(e) => setRemote(e.target.checked)}
                  className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
                />
                <span className="text-sm">Remote only</span>
              </label>
              <Button type="submit" disabled={isLoading} className="w-full sm:w-auto">
                {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
                Search
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-md bg-destructive/10 p-4 text-destructive">
          Error: {error instanceof Error ? error.message : 'Failed to search jobs'}
        </div>
      )}

      {jobsData && jobsData.data && jobsData.data.length > 0 && (
        <div className="space-y-4">
          {jobsData.data.map((job) => {
            const isExpanded = expandedJobs[job.jobId]
            return (
              <Card key={job.jobId} className="overflow-hidden">
                <CardHeader className="pb-2">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <h3 className="text-lg font-semibold truncate">{job.title}</h3>
                      <div className="flex flex-wrap items-center gap-2 mt-1 text-sm text-muted-foreground">
                        {job.company && (
                          <span className="flex items-center gap-1 font-medium text-foreground">
                            <Briefcase className="h-3.5 w-3.5" />
                            {job.company}
                          </span>
                        )}
                        {job.location && (
                          <span className="flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5" />
                            {job.location}
                          </span>
                        )}
                        {job.remote && (
                          <span className="flex items-center gap-1">
                            <Globe className="h-3.5 w-3.5" />
                            Remote
                          </span>
                        )}
                        {job.seniority && (
                          <Badge variant="secondary" className="ml-2">{job.seniority}</Badge>
                        )}
                        <Badge variant="outline" className="ml-2">
                          {job.source}
                        </Badge>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => toggleExpand(job.jobId)}
                        className="whitespace-nowrap"
                      >
                        {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleTailor(job.jobId)}
                        disabled={isLoading}
                      >
                        Tailor CV
                      </Button>
                      <Button size="sm" onClick={() => handleApply(job.jobId, job.url)} disabled={isLoading}>
                        Apply
                      </Button>
                      <a
                        href={
                          job.url ||
                          `https://google.com/search?q=${encodeURIComponent(job.title + ' ' + (job.company || ''))}`
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        title={job.url ? 'Buka lowongan asli' : 'Cari lowongan di web'}
                      >
                        <Button variant="ghost" size="icon">
                          <ExternalLink className="h-4 w-4" />
                        </Button>
                      </a>
                    </div>
                  </div>
                </CardHeader>
                {tailorResults[job.jobId] && (
                  <CardContent className="pt-0">
                    <div className="rounded-md border bg-muted/40 p-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">
                          Coverage: {tailorResults[job.jobId]!.coverage.score}%
                        </span>
                        <span className="text-muted-foreground">
                          Must-have: {tailorResults[job.jobId]!.coverage.mustHaveScore}%
                        </span>
                        <span className="text-muted-foreground">
                          Violations: {tailorResults[job.jobId]!.violations.length}
                        </span>
                        <span className="text-muted-foreground">
                          Variant: {tailorResults[job.jobId]!.variantId.slice(0, 8)}...
                        </span>
                      </div>
                      {tailorResults[job.jobId]!.violations.length > 0 && (
                        <ul className="mt-2 list-inside list-disc text-xs text-destructive">
                          {tailorResults[job.jobId]!.violations.slice(0, 3).map((v, i) => (
                            <li key={i}>{v.detail}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </CardContent>
                )}
                {isExpanded && job.description && (
                  <CardContent className="pt-0">
                    <div className="prose prose-sm max-w-none text-sm text-muted-foreground whitespace-pre-wrap">
                      {job.description.slice(0, 2000)}{job.description.length > 2000 ? '...' : ''}
                    </div>
                  </CardContent>
                )}
              </Card>
            )
          })}
        </div>
      )}

      {!isLoading && jobsData && jobsData.data.length === 0 && (
        <div className="text-center py-12">
          <Briefcase className="mx-auto h-12 w-12 text-muted-foreground/50" />
          <h3 className="mt-4 text-lg font-medium">Belum ada lowongan yang cocok</h3>
          <p className="mt-2 text-muted-foreground">
            Database mungkin masih kosong. Jalankan ingest terlebih dahulu:
          </p>
          <code className="mt-3 inline-block rounded bg-muted px-3 py-2 text-sm">
            docker compose exec api bun run cli ingest --limit 50
          </code>
        </div>
      )}

      {!shouldFetch && !isLoading && (
        <div className="text-center py-12">
          <Briefcase className="mx-auto h-12 w-12 text-muted-foreground/50" />
          <h3 className="mt-4 text-lg font-medium">Start your job search</h3>
          <p className="mt-2 text-muted-foreground">Enter a search query or filter to find jobs</p>
        </div>
      )}

      {isLoading && !jobsData && (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => (
            <Card key={i} className="animate-pulse">
              <CardHeader>
                <div className="h-6 bg-muted w-3/4" />
                <div className="h-4 bg-muted w-1/2 mt-2" />
              </CardHeader>
              <CardContent>
                <div className="h-4 bg-muted w-full" />
                <div className="h-4 bg-muted w-2/3 mt-2" />
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}