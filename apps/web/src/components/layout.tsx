import { Outlet, Link, useLocation } from 'react-router-dom'
import { cn } from '@/lib/utils'
import {
  LayoutDashboard,
  Briefcase,
  ListChecks,
  Rocket,
  FileText,
  TrendingUp,
  Settings,
  ShieldCheck,
  Menu,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { ThemeToggle } from '@/components/theme-toggle'
import { useI18n } from '@/i18n/provider'

export function Layout() {
  const location = useLocation()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const { t } = useI18n()

  const navigation = [
    { name: t('nav.dashboard'), href: '/dashboard', icon: LayoutDashboard },
    { name: t('nav.jobs'), href: '/jobs', icon: Briefcase },
    { name: t('nav.shortlist'), href: '/shortlist', icon: ListChecks },
    { name: t('nav.applyRun'), href: '/apply-run', icon: Rocket },
    { name: t('nav.applications'), href: '/applications', icon: FileText },
    { name: t('nav.insights'), href: '/insights', icon: TrendingUp },
    { name: t('nav.cv'), href: '/cv', icon: FileText },
    { name: t('nav.settings'), href: '/settings', icon: Settings },
    { name: t('nav.privacy'), href: '/privacy', icon: ShieldCheck },
  ]

  return (
    <div className="min-h-screen bg-background">
      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 w-64 transform bg-card border-r transition-transform duration-200 ease-in-out lg:translate-x-0',
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        <div className="flex h-16 items-center justify-between px-4 border-b">
          <Link to="/dashboard" className="font-semibold text-lg">
            Job Hooker
          </Link>
          <div className="flex items-center gap-1">
            <ThemeToggle />
            <button
              className="lg:hidden p-2"
              onClick={() => setSidebarOpen(false)}
              aria-label={t('nav.closeSidebar')}
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <nav className="p-4 space-y-1">
          {navigation.map((item) => {
            const isActive = location.pathname === item.href
            return (
              <Link
                key={item.href}
                to={item.href}
                className={cn(
                  'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  isActive
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
                )}
              >
                <item.icon className="h-5 w-5" />
                {item.name}
              </Link>
            )
          })}
        </nav>
      </aside>

      {/* Main content */}
      <div className="lg:pl-64">
        {/* Mobile header */}
        <header className="sticky top-0 z-30 flex h-16 items-center gap-4 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 lg:hidden px-4">
          <button
            className="p-2"
            onClick={() => setSidebarOpen(true)}
            aria-label={t('nav.openSidebar')}
          >
            <Menu className="h-5 w-5" />
          </button>
          <h1 className="font-semibold">Job Hooker</h1>
          <div className="ml-auto">
            <ThemeToggle />
          </div>
        </header>

        <main className="p-4 lg:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
