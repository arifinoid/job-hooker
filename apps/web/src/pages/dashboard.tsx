import { useQuery } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Briefcase, FileText, TrendingUp, Plus } from 'lucide-react'
import { Link } from 'react-router-dom'
import { statsApi } from '@/api'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n/provider'

export function Dashboard() {
  const { t } = useI18n()
  const {
    data: statsData,
    isLoading: statsLoading,
    isError: statsError,
    refetch: refetchStats,
  } = useQuery({
    queryKey: ['dashboard', 'stats'],
    queryFn: statsApi.dashboard,
  })

  const totalApplications = Object.values(statsData?.data.applications ?? {}).reduce(
    (sum, count) => sum + count,
    0
  )

  const stats = [
    {
      name: t('dashboard.stat.applications'),
      value: totalApplications,
      icon: FileText,
      color: 'text-blue-500',
      bg: 'bg-blue-100 dark:bg-blue-900/30',
      href: '/applications',
    },
    {
      name: t('dashboard.stat.activeJobs'),
      value: statsData?.data.jobs ?? 0,
      icon: Briefcase,
      color: 'text-green-500',
      bg: 'bg-green-100 dark:bg-green-900/30',
      href: '/jobs',
    },
    {
      name: t('dashboard.stat.healthySources'),
      value: `${statsData?.data.sources.healthy ?? 0}/${statsData?.data.sources.total ?? 0}`,
      icon: TrendingUp,
      color:
        (statsData?.data.sources.unhealthy ?? 0) > 0 ? 'text-yellow-500' : 'text-green-500',
      bg:
        (statsData?.data.sources.unhealthy ?? 0) > 0
          ? 'bg-yellow-100 dark:bg-yellow-900/30'
          : 'bg-green-100 dark:bg-green-900/30',
      href: '/settings',
    },
  ]

  if (statsError) {
    return (
      <Card className="border-destructive/50">
        <CardHeader>
          <CardTitle className="text-sm font-medium">{t('common.error')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">{t('dashboard.error.loadFailed')}</p>
          <Button variant="outline" size="sm" onClick={() => void refetchStats()}>
            {t('common.retry')}
          </Button>
        </CardContent>
      </Card>
    )
  }

  if (statsLoading) {
    return (
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3].map((i) => (
          <Card key={i} className="animate-pulse">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">{t('common.loading')}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-4 bg-muted w-3/4" />
            </CardContent>
          </Card>
        ))}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight">{t('dashboard.title')}</h1>
        <Link to="/jobs" className="hidden sm:inline-flex">
          <Button asChild>
            <Link to="/jobs">
              <Plus className="mr-2 h-4 w-4" />
              {t('dashboard.searchJobs')}
            </Link>
          </Button>
        </Link>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {stats.map((stat) => (
          <Card key={stat.name}>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">{stat.name}</CardTitle>
              <stat.icon className={cn('h-4 w-4', stat.color)} />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{stat.value}</div>
              <Link
                to={stat.href}
                className={cn(
                  'inline-flex items-center mt-2 text-sm font-medium transition-colors',
                  stat.color.replace('text-', 'hover:')
                )}
              >
                {t('dashboard.viewDetails')}
              </Link>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t('dashboard.quickActions')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-4">
          <Link to="/jobs">
            <Button asChild>
              <Link to="/jobs">
                <Plus className="mr-2 h-4 w-4" />
                {t('dashboard.searchJobs')}
              </Link>
            </Button>
          </Link>
          <Link to="/applications">
            <Button variant="outline" asChild>
              <Link to="/applications">
                {t('dashboard.viewApplications')}
              </Link>
            </Button>
          </Link>
          <Link to="/settings">
            <Button variant="outline" asChild>
              <Link to="/settings">
                {t('nav.settings')}
              </Link>
            </Button>
          </Link>
        </CardContent>
      </Card>
    </div>
  )
}
