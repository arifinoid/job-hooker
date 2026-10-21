import { CvManager } from '@/components/cv-manager'

export function Cv() {
  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Master CV</h1>
        <p className="text-sm text-muted-foreground">
          Upload, edit, dan kelola versi CV yang dipakai untuk tailoring.
        </p>
      </div>
      <CvManager />
    </div>
  )
}
