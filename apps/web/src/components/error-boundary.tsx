import { Component, type ReactNode } from 'react'
import { useI18n } from '@/i18n/provider'

interface Props {
  children: ReactNode
  title: string
  body: string
  reloadLabel: string
}

interface State {
  hasError: boolean
}

class ErrorBoundaryInner extends Component<Props, State> {
  override state: State = { hasError: false }

  static getDerivedStateFromError(): State {
    return { hasError: true }
  }

  override componentDidCatch(error: Error) {
    console.error('[app] uncaught error', error)
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center p-8">
          <div className="space-y-4 text-center">
            <h1 className="text-xl font-semibold">{this.props.title}</h1>
            <p className="text-muted-foreground">{this.props.body}</p>
            <button
              className="rounded-md border px-4 py-2 text-sm font-medium hover:bg-accent"
              onClick={() => window.location.reload()}
            >
              {this.props.reloadLabel}
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

/** Catches render errors so a crash shows a message instead of a white screen. */
export function ErrorBoundary({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  return (
    <ErrorBoundaryInner
      title={t('common.errorBoundaryTitle')}
      body={t('common.errorBoundaryBody')}
      reloadLabel={t('common.errorBoundaryReload')}
    >
      {children}
    </ErrorBoundaryInner>
  )
}
