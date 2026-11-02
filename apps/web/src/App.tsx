import { Routes, Route, Navigate } from 'react-router-dom'
import { Layout } from '@/components/layout'
import { ErrorBoundary } from '@/components/error-boundary'
import { Dashboard } from '@/pages/dashboard'
import { Jobs } from '@/pages/jobs'
import { Shortlist } from '@/pages/shortlist'
import { ApplyRun } from '@/pages/apply-run'
import { Applications } from '@/pages/applications'
import { Cv } from '@/pages/cv'
import { Settings } from '@/pages/settings'
import { ApplyReview } from '@/pages/apply-review'
import { Privacy } from '@/pages/privacy'
import { Insights } from '@/pages/insights'
import { Variant } from '@/pages/variant'

export function App() {
  return (
    <ErrorBoundary>
      <Routes>
        <Route path="/" element={<Layout />}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="jobs" element={<Jobs />} />
          <Route path="shortlist" element={<Shortlist />} />
          <Route path="apply-run" element={<ApplyRun />} />
          <Route path="applications" element={<Applications />} />
          <Route path="insights" element={<Insights />} />
          <Route path="variants/:variantId" element={<Variant />} />
          <Route path="cv" element={<Cv />} />
          <Route path="settings" element={<Settings />} />
          <Route path="privacy" element={<Privacy />} />
          <Route path="apply/review/:applicationId" element={<ApplyReview />} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Route>
      </Routes>
    </ErrorBoundary>
  )
}
