import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { privacyApi } from '@/api'
import { toast } from '@/hooks/use-toast'
import { Download, Trash2, UserX, ShieldCheck, Loader2, AlertTriangle } from 'lucide-react'

/** What the user is about to destroy, so the button can ask first. */
type PendingAction = 'data' | 'account' | null

export function Privacy() {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState<PendingAction>(null)

  const { data: policy, isLoading: policyLoading } = useQuery({
    queryKey: ['privacy', 'policy'],
    queryFn: privacyApi.policy,
  })

  const downloadMutation = useMutation({
    mutationFn: async () => {
      const response = await privacyApi.export()
      const blob = new Blob([JSON.stringify(response.data, null, 2)], {
        type: 'application/json',
      })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `job-hooker-data-${new Date().toISOString().slice(0, 10)}.json`
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
    },
    onSuccess: () => {
      toast({ title: 'Your data was downloaded', description: 'The file holds everything the database knows about you.' })
    },
    onError: (err) => {
      toast({
        title: 'Download failed',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (action: 'data' | 'account') =>
      action === 'data' ? privacyApi.deleteData() : privacyApi.deleteAccount(),
    onSuccess: (result, action) => {
      setPending(null)
      queryClient.invalidateQueries()
      const removed = Object.entries(result.data.tables)
        .filter(([, count]) => count > 0)
        .map(([table, count]) => `${table}: ${count}`)
        .join(', ')
      toast({
        title: action === 'data' ? 'Your data was deleted' : 'Your account was deleted',
        description: removed || 'Nothing was left to delete.',
      })
    },
    onError: (err) => {
      toast({
        title: 'Deletion failed',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      })
    },
  })

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Data &amp; Privacy</h1>
          <p className="text-muted-foreground mt-1">
            What the database holds about you, how long it is kept, and how to take it with you.
          </p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5" />
            Your data
          </CardTitle>
          <CardDescription>
            The CV, the tailored variants, the applications and the outcomes are your personal data.
            They are stored encrypted at rest and they are never removed by a timer — only by you.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <Button
              onClick={() => downloadMutation.mutate()}
              disabled={downloadMutation.isPending}
            >
              {downloadMutation.isPending ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Download className="h-4 w-4 mr-2" />
              )}
              Download my data
            </Button>
            <Button
              variant="outline"
              onClick={() => setPending('data')}
              disabled={deleteMutation.isPending}
            >
              <Trash2 className="h-4 w-4 mr-2" />
              Delete my data
            </Button>
            <Button
              variant="outline"
              onClick={() => setPending('account')}
              disabled={deleteMutation.isPending}
            >
              <UserX className="h-4 w-4 mr-2" />
              Delete my account
            </Button>
          </div>

          {pending && (
            <div className="rounded-md border border-destructive/50 bg-destructive/5 p-4 space-y-3">
              <div className="flex items-start gap-2 text-sm">
                <AlertTriangle className="h-4 w-4 mt-0.5 text-destructive shrink-0" />
                <div>
                  <p className="font-medium">
                    {pending === 'data'
                      ? 'Delete your CV, the tailored variants, the matches, the applications and the outcomes?'
                      : 'Delete your account and everything in it?'}
                  </p>
                  <p className="text-muted-foreground mt-1">
                    {pending === 'data'
                      ? 'The account stays, but the data is gone for good — there is no undo.'
                      : 'The account and everything in it are gone for good — there is no undo.'}
                  </p>
                </div>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="destructive"
                  onClick={() => deleteMutation.mutate(pending)}
                  disabled={deleteMutation.isPending}
                >
                  {deleteMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                  Yes, delete it
                </Button>
                <Button variant="ghost" onClick={() => setPending(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Retention policy</CardTitle>
          <CardDescription>
            How long every table is kept. The operational data expires on its own; the personal data is
            only removed when you ask for it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {policyLoading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading the policy...
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-muted-foreground border-b">
                    <th className="py-2 pr-4 font-medium">Table</th>
                    <th className="py-2 pr-4 font-medium">Kept for</th>
                    <th className="py-2 pr-4 font-medium">Kind</th>
                    <th className="py-2 font-medium">Why</th>
                  </tr>
                </thead>
                <tbody>
                  {(policy?.data ?? []).map((rule) => (
                    <tr key={rule.table} className="border-b last:border-0 align-top">
                      <td className="py-2 pr-4 font-mono text-xs">{rule.table}</td>
                      <td className="py-2 pr-4 whitespace-nowrap">
                        {rule.ttlDays === null ? (
                          <span className="text-muted-foreground">until you delete it</span>
                        ) : (
                          `${rule.ttlDays} days`
                        )}
                      </td>
                      <td className="py-2 pr-4">
                        <Badge variant={rule.personal ? 'default' : 'secondary'}>
                          {rule.personal ? 'personal' : 'operational'}
                        </Badge>
                      </td>
                      <td className="py-2 text-muted-foreground">{rule.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Separator className="my-4" />
          <p className="text-xs text-muted-foreground">
            The same policy is in the code (<code>packages/db/src/retention.ts</code>) and in the
            documentation (<code>docs/06-privacy.md</code>), so the three cannot drift apart.
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
