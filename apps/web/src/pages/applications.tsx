import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { applicationsApi } from '@/api'
import { cn } from '@/lib/utils'
import { formatDistanceToNow } from 'date-fns'
import { Loader2, FileText, Plus, Search, Filter, ChevronDown, ChevronUp } from 'lucide-react'
import { toast } from '@/hooks/use-toast'
import { useDebouncedValue } from '@/hooks/use-debounced-value'

const statusColors: Record<string, string> = {
  found: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200',
  shortlisted: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
  tailored: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300',
  applied: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
  replied: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900/30 dark:text-cyan-300',
  interview: 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300',
  offer: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
  rejected: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
  ghosted: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400',
}

export function Applications() {
  const queryClient = useQueryClient()
  const [statusFilter, setStatusFilter] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [expandedApps, setExpandedApps] = useState<Record<string, boolean>>({})
  const debouncedSearch = useDebouncedValue(searchQuery, 400)

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['applications', 'list', { status: statusFilter, search: debouncedSearch }],
    queryFn: () =>
      applicationsApi.list({
        status: statusFilter || undefined,
        search: debouncedSearch || undefined,
        limit: 50,
      }),
  })

  const createMutation = useMutation({
    mutationFn: (jobId: string) => applicationsApi.create({ jobId, channel: 'url' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['applications'] })
      toast({ title: 'Applied', description: 'Application created' })
    },
    onError: (err) => {
      toast({ title: 'Error', description: err instanceof Error ? err.message : 'Failed to apply', variant: 'destructive' })
    },
  })

  const outcomeMutation = useMutation({
    mutationFn: ({ applicationId, kind }: { applicationId: string; kind: string }) =>
      applicationsApi.outcome(applicationId, { kind: kind as any }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['applications'] })
      toast({ title: 'Updated', description: 'Outcome recorded' })
    },
    onError: (err) => {
      toast({ title: 'Error', description: err instanceof Error ? err.message : 'Failed to record outcome', variant: 'destructive' })
    },
  })

  const toggleExpand = (id: string) => {
    setExpandedApps(prev => ({ ...prev, [id]: !prev[id] }))
  }

  const statusOptions = [
    { value: '', label: 'All Status' },
    { value: 'found', label: 'Found' },
    { value: 'shortlisted', label: 'Shortlisted' },
    { value: 'tailored', label: 'Tailored' },
    { value: 'applied', label: 'Applied' },
    { value: 'replied', label: 'Replied' },
    { value: 'interview', label: 'Interview' },
    { value: 'offer', label: 'Offer' },
    { value: 'rejected', label: 'Rejected' },
    { value: 'ghosted', label: 'Ghosted' },
  ]

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight">Applications</h1>
      </div>

      <Card className="overflow-hidden" data-tour="applications">
        <CardHeader>
          <CardTitle>Filter & Search</CardTitle>
        </CardHeader>
        <CardContent>
          {/* `gap-4` (not `space-y-4`): the space utility adds a top margin to
              every child but the first, which pushed the select and the button
              16px below the input. */}
          <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 items-center">
            <div>
              <label htmlFor="search" className="sr-only">Search applications</label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="search"
                  placeholder="Search by job title or company..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-10"
                />
              </div>
            </div>
            <div>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="Filter by status" />
                </SelectTrigger>
                <SelectContent>
                  {statusOptions.map(opt => (
                    <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button type="button" onClick={() => refetch()} disabled={isLoading} className="w-full sm:w-auto">
              {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Filter className="mr-2 h-4 w-4" />}
              Refresh
            </Button>
          </form>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-md bg-destructive/10 p-4 text-destructive">
          Error: {error instanceof Error ? error.message : 'Failed to load applications'}
        </div>
      )}

      {data && data.data && data.data.length > 0 && (
        <div className="space-y-4">
          {data.data.map((app) => {
            const isExpanded = expandedApps[app.applicationId]
            const statusColor = statusColors[app.status] || 'bg-gray-100 text-gray-800'
            return (
              <Card key={app.applicationId} className="overflow-hidden">
                <CardHeader className="pb-2">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="text-lg font-semibold truncate">
                          {app.jobTitle || `${app.jobId.slice(0, 8)}...`}
                        </h3>
                        <Badge className={cn(statusColor, 'capitalize')}>{app.status}</Badge>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-1 text-sm text-muted-foreground">
                        {app.jobCompany && <span>{app.jobCompany}</span>}
                        <span>CV Variant: {app.cvVariantId?.slice(0, 8) || '—'}</span>
                        <span>Channel: {app.channel || '—'}</span>
                        <span>Updated: {app.updatedAt ? formatDistanceToNow(new Date(app.updatedAt), { addSuffix: true }) : '—'}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => toggleExpand(app.applicationId)}
                        className="whitespace-nowrap"
                      >
                        {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          if (app.jobUrl) {
                            window.open(app.jobUrl, '_blank', 'noopener,noreferrer')
                          } else {
                            createMutation.mutate(app.jobId)
                          }
                        }}
                        disabled={isLoading || createMutation.isPending}
                      >
                        {createMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
                        {app.jobUrl ? 'Open Job' : 'Apply'}
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                {isExpanded && (
                  <CardContent className="pt-0">
                    <div className="space-y-3 pt-4 border-t">
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div>
                          <label className="text-sm font-medium text-muted-foreground">Application ID</label>
                          <p className="font-mono text-sm">{app.applicationId}</p>
                        </div>
                        <div>
                          <label className="text-sm font-medium text-muted-foreground">Job ID</label>
                          <p className="font-mono text-sm">{app.jobId}</p>
                        </div>
                        <div>
                          <label className="text-sm font-medium text-muted-foreground">CV Variant ID</label>
                          <p className="font-mono text-sm">{app.cvVariantId || '—'}</p>
                        </div>
                        <div>
                          <label className="text-sm font-medium text-muted-foreground">Channel</label>
                          <p>{app.channel || '—'}</p>
                        </div>
                        <div>
                          <label className="text-sm font-medium text-muted-foreground">Applied At</label>
                          <p>{app.appliedAt ? new Date(app.appliedAt).toLocaleString() : 'Not applied'}</p>
                        </div>
                        <div>
                          <label className="text-sm font-medium text-muted-foreground">Updated At</label>
                          <p>{new Date(app.updatedAt).toLocaleString()}</p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {['replied', 'interview', 'offer', 'rejected', 'ghosted'].map(kind => (
                          <Button
                            key={kind}
                            variant="outline"
                            size="sm"
                            onClick={() => outcomeMutation.mutate({ applicationId: app.applicationId, kind })}
                            disabled={outcomeMutation.isPending}
                          >
                            Mark {kind.charAt(0).toUpperCase() + kind.slice(1)}
                          </Button>
                        ))}
                      </div>
                    </div>
                  </CardContent>
                )}
              </Card>
            )
          })}
        </div>
      )}

      {!data && !isLoading && (
        <div className="text-center py-12">
          <FileText className="mx-auto h-12 w-12 text-muted-foreground/50" />
          <h3 className="mt-4 text-lg font-medium">No applications yet</h3>
          <p className="mt-2 text-muted-foreground">Search jobs and start applying</p>
        </div>
      )}

      {isLoading && !data && (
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