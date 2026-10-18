import { useQuery } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Briefcase, FileText, TrendingUp, Plus } from 'lucide-react'
import { Link } from 'react-router-dom'
import { applicationsApi, healthApi } from '@/api'
import { cn } from '@/lib/utils'

export function Dashboard() {
  const { data: health, isLoading: healthLoading } = useQuery({
    queryKey: ['health'],
    queryFn: healthApi.check,
  })

  const { data: appsData, isLoading: appsLoading } = useQuery({
    queryKey: ['applications', 'stats'],
    queryFn: () => applicationsApi.stats(),
  })

  const stats = [
    {
      name: 'Applications',
      value: appsData?.data?.applied || 0,
      icon: FileText,
      color: 'text-blue-500',
      bg: 'bg-blue-100 dark:bg-blue-900/30',
      href: '/applications',
    },
    {
      name: 'Jobs Tracked',
      value: 0,
      icon: Briefcase,
      color: 'text-green-500',
      bg: 'bg-green-100 dark:bg-green-900/30',
      href: '/jobs',
    },
    {
      name: 'API Status',
      value: health?.data?.ok ? 'Healthy' : 'Down',
      icon: TrendingUp,
      color: health?.data?.ok ? 'text-green-500' : 'text-red-500',
      bg: health?.data?.ok ? 'bg-green-100 dark:bg-green-900/30' : 'bg-red-100 dark:bg-red-900/30',
      href: '/settings',
    },
  ]

  if (healthLoading || appsLoading) {
    return (
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3].map((i) => (
          <Card key={i} className="animate-pulse">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Loading...</CardTitle>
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
        <h1 className="text-3xl font-bold tracking-tight">Dashboard</h1>
        <Link to="/jobs" className="hidden sm:inline-flex">
          <Button asChild>
            <Link to="/jobs">
              <Plus className="mr-2 h-4 w-4" />
              Search Jobs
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
                View details →
              </Link>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Quick Actions</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-4">
          <Link to="/jobs">
            <Button asChild>
              <Link to="/jobs">
                <Plus className="mr-2 h-4 w-4" />
                Search Jobs
              </Link>
            </Button>
          </Link>
          <Link to="/applications">
            <Button variant="outline" asChild>
              <Link to="/applications">
                View Applications
              </Link>
            </Button>
          </Link>
          <Link to="/settings">
            <Button variant="outline" asChild>
              <Link to="/settings">
                Settings
              </Link>
            </Button>
          </Link>
        </CardContent>
      </Card>
    </div>
  )
}