import { useState } from 'react'
import { useQuery, useMutation } from '@tanstack/react-query'
import { Card, CardHeader, CardContent, CardTitle } from '@/components/ui/card'
import { Button, Input, Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui'
import { Search, Loader2, ChevronDown, ChevronUp } from 'lucide-react'
import { jobsApi, applicationsApi } from '@/api'
import { toast } from '@/hooks/use-toast'

export function Shortlist() {
  const [query, setQuery] = useState('')
  const [seniority, setSeniority] = useState('')
  const [remote, setRemote] = useState(false)
  const [location, setLocation] = useState('')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['shortlist', { query, seniority, remote, location }],
    queryFn: () =>
      jobsApi.shortlist({
        query,
        seniority: seniority || undefined,
        remote: remote || undefined,
        location: location || undefined,
        limit: 30,
      }),
    enabled: !!query,
  })

  const tailorMut = useMutation({
    mutationFn: (jobId: string) => jobsApi.tailor({ jobId, deterministicOnly: true }),
    onSuccess: (res) => {
      toast({ title: 'CV tailored', description: `Variant ${res.data.variantId.slice(0, 8)}... created` })
    },
    onError: (e) => {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Tailor failed', variant: 'destructive' })
    },
  })

  const applyMut = useMutation({
    mutationFn: (jobId: string) => applicationsApi.create({ jobId, channel: 'url' }),
    onSuccess: () => toast({ title: 'Applied', description: 'Application created' }),
    onError: (e) => {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Apply failed', variant: 'destructive' })
    },
  })

  const toggle = (id: string) => setExpanded((p) => ({ ...p, [id]: !p[id] }))

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold">Shortlist</h1>
      <Card className="p-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Input placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <Select value={seniority} onValueChange={setSeniority}>
            <SelectTrigger><SelectValue placeholder="Seniority" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="">All</SelectItem>
              <SelectItem value="junior">Junior</SelectItem>
              <SelectItem value="mid">Mid</SelectItem>
              <SelectItem value="senior">Senior</SelectItem>
              <SelectItem value="lead">Lead</SelectItem>
            </SelectContent>
          </Select>
          <Input placeholder="Location…" value={location} onChange={(e) => setLocation(e.target.value)} />
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={remote} onChange={(e) => setRemote(e.target.checked)} className="h-4 w-4" />
            Remote only
          </label>
        </div>
        <Button className="mt-3" onClick={() => refetch()} disabled={isLoading}>
          {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
          Search
        </Button>
      </Card>

      {error && <div className="text-destructive">Error: {error.message}</div>}
      {isLoading && <div className="animate-pulse">Loading…</div>}

      {data?.data?.length > 0 && (
        <div className="space-y-4">
          {data.data.map((job) => {
            const isExp = expanded[job.jobId] ?? false
            return (
              <Card key={job.jobId}>
                <CardHeader className="flex justify-between">
                  <CardTitle>{job.title}</CardTitle>
                  <Button size="sm" variant="outline" onClick={() => toggle(job.jobId)}>
                    {isExp ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                  </Button>
                </CardHeader>
                {isExp && (
                  <CardContent>
                    <p>{job.description?.slice(0, 200)}…</p>
                    <div className="flex gap-2 mt-2">
                      <Button size="sm" onClick={() => tailorMut.mutate(job.jobId)} disabled={tailorMut.isLoading}>Tailor CV</Button>
                      <Button size="sm" onClick={() => applyMut.mutate(job.jobId)} disabled={applyMut.isLoading}>Apply</Button>
                    </div>
                  </CardContent>
                )}
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
