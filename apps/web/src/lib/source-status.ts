/**
 * The status of a connector, as the API reports it.
 *
 * The API sends the `ConnectorStatus` of `packages/core`: "running", "ok",
 * "degraded", or "failed". The Settings page used to look for "success", a
 * value the API never sends, so every source showed a gray dot and a gray
 * label no matter how the run went (JH-055).
 *
 * The module is plain data and a plain function, so the mapping can be
 * checked in CI: the web app has no test runner, but `scripts/` can import
 * this file.
 */

/** The status of a connector run, as the API sends it. */
export type ConnectorStatus = 'running' | 'ok' | 'degraded' | 'failed'

/** How a status is shown. */
export type SourceTone = 'ok' | 'warn' | 'error' | 'busy' | 'unknown'

const TONES: Record<ConnectorStatus, SourceTone> = {
  running: 'busy',
  ok: 'ok',
  degraded: 'warn',
  failed: 'error',
}

/**
 * The tone of a status.
 *
 * An unknown value is not a crash: the API can grow a status, and the page
 * then shows the neutral tone instead of a wrong one.
 */
export function sourceTone(status: string): SourceTone {
  return TONES[status as ConnectorStatus] ?? 'unknown'
}

/** The class of the status dot. */
export function sourceDotClass(status: string): string {
  switch (sourceTone(status)) {
    case 'ok':
      return 'bg-green-500'
    case 'warn':
      return 'bg-yellow-500'
    case 'error':
      return 'bg-red-500'
    case 'busy':
      return 'bg-blue-500'
    default:
      return 'bg-gray-400'
  }
}

/** The class of the status label. */
export function sourceTextClass(status: string): string {
  switch (sourceTone(status)) {
    case 'ok':
      return 'text-green-600'
    case 'warn':
      return 'text-yellow-600'
    case 'error':
      return 'text-red-600'
    case 'busy':
      return 'text-blue-600'
    default:
      return 'text-gray-600'
  }
}
