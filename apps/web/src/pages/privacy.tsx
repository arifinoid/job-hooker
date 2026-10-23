import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { privacyApi } from '@/api'
import { toast } from '@/hooks/use-toast'
import { Download, Trash2, UserX, ShieldCheck, Loader2, AlertTriangle } from 'lucide-react'
import { useI18n } from '@/i18n/provider'

/** What the user is about to destroy, so the button can ask first. */
type PendingAction = 'data' | 'account' | null

export function Privacy() {
  const queryClient = useQueryClient()
  const { t } = useI18n()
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
      toast({
        title: t('privacy.toast.downloaded'),
        description: t('privacy.toast.downloadedDesc'),
      })
    },
    onError: (err) => {
      toast({
        title: t('privacy.toast.downloadFailed'),
        description: err instanceof Error ? err.message : t('common.unknownError'),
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
        title: action === 'data' ? t('privacy.toast.dataDeleted') : t('privacy.toast.accountDeleted'),
        description: removed || t('privacy.toast.nothingToDelete'),
      })
    },
    onError: (err) => {
      toast({
        title: t('privacy.toast.deletionFailed'),
        description: err instanceof Error ? err.message : t('common.unknownError'),
        variant: 'destructive',
      })
    },
  })

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{t('privacy.title')}</h1>
          <p className="text-muted-foreground mt-1">
            {t('privacy.subtitle')}
          </p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5" />
            {t('privacy.dataTitle')}
          </CardTitle>
          <CardDescription>
            {t('privacy.dataDescription')}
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
              {t('privacy.download')}
            </Button>
            <Button
              variant="outline"
              onClick={() => setPending('data')}
              disabled={deleteMutation.isPending}
            >
              <Trash2 className="h-4 w-4 mr-2" />
              {t('privacy.deleteData')}
            </Button>
            <Button
              variant="outline"
              onClick={() => setPending('account')}
              disabled={deleteMutation.isPending}
            >
              <UserX className="h-4 w-4 mr-2" />
              {t('privacy.deleteAccount')}
            </Button>
          </div>

          {pending && (
            <div className="rounded-md border border-destructive/50 bg-destructive/5 p-4 space-y-3">
              <div className="flex items-start gap-2 text-sm">
                <AlertTriangle className="h-4 w-4 mt-0.5 text-destructive shrink-0" />
                <div>
                  <p className="font-medium">
                    {pending === 'data' ? t('privacy.confirmData') : t('privacy.confirmAccount')}
                  </p>
                  <p className="text-muted-foreground mt-1">
                    {pending === 'data' ? t('privacy.confirmDataHint') : t('privacy.confirmAccountHint')}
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
                  {t('privacy.confirmYes')}
                </Button>
                <Button variant="ghost" onClick={() => setPending(null)}>
                  {t('common.cancel')}
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('privacy.retention.title')}</CardTitle>
          <CardDescription>
            {t('privacy.retention.description')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {policyLoading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t('privacy.retention.loading')}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-muted-foreground border-b">
                    <th className="py-2 pr-4 font-medium">{t('privacy.retention.table')}</th>
                    <th className="py-2 pr-4 font-medium">{t('privacy.retention.keptFor')}</th>
                    <th className="py-2 pr-4 font-medium">{t('privacy.retention.kind')}</th>
                    <th className="py-2 font-medium">{t('privacy.retention.why')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(policy?.data ?? []).map((rule) => (
                    <tr key={rule.table} className="border-b last:border-0 align-top">
                      <td className="py-2 pr-4 font-mono text-xs">{rule.table}</td>
                      <td className="py-2 pr-4 whitespace-nowrap">
                        {rule.ttlDays === null ? (
                          <span className="text-muted-foreground">{t('privacy.retention.untilDelete')}</span>
                        ) : (
                          t('privacy.retention.days', { count: rule.ttlDays })
                        )}
                      </td>
                      <td className="py-2 pr-4">
                        <Badge variant={rule.personal ? 'default' : 'secondary'}>
                          {rule.personal ? t('privacy.retention.personal') : t('privacy.retention.operational')}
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
            {t('privacy.retention.samePolicy')}
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
