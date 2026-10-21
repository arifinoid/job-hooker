import { useEffect, useRef, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { cvApi } from '@/api'
import { AlertCircle, FileText, History, Loader2, Save, Upload } from 'lucide-react'
import { toast } from '@/hooks/use-toast'
import { formatDistanceToNow } from 'date-fns'

export function CvManager() {
  const queryClient = useQueryClient()
  const [cvFile, setCvFile] = useState<File | null>(null)
  const [cvEdit, setCvEdit] = useState({ name: '', email: '', summary: '', skills: '' })
  const fileInputRef = useRef<HTMLInputElement>(null)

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
        title: 'Master CV saved',
        description: `v${result.data.version} · ${result.data.experience} experience · ${result.data.facts} facts`,
      })
      setCvFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      queryClient.invalidateQueries({ queryKey: ['cv'] })
      refetchCv()
    },
    onError: (err) => {
      toast({
        title: 'Failed to parse CV',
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
        title: `Master CV v${result.data.version} saved`,
        description: `${result.data.facts} facts recalculated. Previous versions remain available.`,
      })
      queryClient.invalidateQueries({ queryKey: ['cv'] })
    },
    onError: (err) => {
      toast({
        title: 'Failed to save CV',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      })
    },
  })

  const cvActivateMutation = useMutation({
    mutationFn: (id: string) => cvApi.activate(id),
    onSuccess: (result) => {
      toast({
        title: `Master CV v${result.data.version} activated`,
        description: 'The previous version was made current without creating a new version.',
      })
      queryClient.invalidateQueries({ queryKey: ['cv'] })
    },
    onError: (err) => {
      toast({
        title: 'Failed to activate version',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      })
    },
  })

  const uploadWarnings = cvUploadMutation.data?.data.warnings ?? []

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-indigo-100 dark:bg-indigo-900/30">
            <FileText className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div>
            <CardTitle>Master CV</CardTitle>
            <CardDescription>Upload, edit, and manage CV versions for tailoring</CardDescription>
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
              <div className="text-xs text-muted-foreground">Name</div>
              <div className="truncate font-semibold">{cvData.data.name || '—'}</div>
            </div>
            <div className="rounded-lg border p-3">
              <div className="text-xs text-muted-foreground">Experience</div>
              <div className="font-semibold">{cvData.data.experience}</div>
            </div>
            <div className="rounded-lg border p-3">
              <div className="text-xs text-muted-foreground">Atomic facts</div>
              <div className="font-semibold">{cvData.data.facts}</div>
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            No master CV yet. Upload one before running Tailor CV.
          </div>
        )}

        {uploadWarnings.length > 0 && (
          <div className="rounded-lg border border-yellow-300 bg-yellow-50 p-3 text-sm dark:border-yellow-900 dark:bg-yellow-950/30">
            <div className="flex items-center gap-2 font-medium text-yellow-800 dark:text-yellow-300">
              <AlertCircle className="h-4 w-4" />
              Parser warnings
            </div>
            <ul className="mt-2 list-inside list-disc space-y-1 text-xs text-yellow-800 dark:text-yellow-300">
              {uploadWarnings.map((warning, index) => (
                <li key={`${index}-${warning}`}>{warning}</li>
              ))}
            </ul>
          </div>
        )}

        {cvDetail?.data && (
          <div className="space-y-3 rounded-lg border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-medium">Edit master CV</div>
                <div className="text-xs text-muted-foreground">
                  Each save creates a new version; atomic facts are recalculated.
                </div>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="cv-name">Name</Label>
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
                <Label htmlFor="cv-summary">Summary</Label>
                <Input
                  id="cv-summary"
                  value={cvEdit.summary}
                  onChange={(e) => setCvEdit((prev) => ({ ...prev, summary: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="cv-skills">Skills (comma-separated)</Label>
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
              Save as new version
            </Button>
          </div>
        )}

        {cvVersions && cvVersions.data.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-medium">
              <History className="h-4 w-4" />
              Version history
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
                    {version.facts} facts
                  </div>
                </div>
                {!version.isCurrent && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => cvActivateMutation.mutate(version.id)}
                    disabled={cvActivateMutation.isPending}
                  >
                    Make current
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
          Format: PDF/DOCX/JSON/TXT, max 10 MB. A new upload creates a new master CV version.
        </p>
      </CardContent>
    </Card>
  )
}
