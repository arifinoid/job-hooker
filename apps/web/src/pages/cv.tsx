import { CvManager } from '@/components/cv-manager'

export function Cv() {
  return (
    <div className="space-y-6 max-w-4xl">
      <div data-tour="cv-master">
        <h1 className="text-3xl font-bold tracking-tight">Master CV</h1>
        <p className="text-sm text-muted-foreground">
          Upload, edit, and manage the CV versions used for tailoring.
        </p>
      </div>
      <CvManager />
    </div>
  )
}
