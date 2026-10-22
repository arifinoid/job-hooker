/**
 * The alert rules.
 *
 * The rules are pure: they turn the state of the system into a list of alerts.
 * Sending them is a separate step, so a rule can be tested without a database
 * and without a webhook.
 */

export type AlertSeverity = "warning" | "critical";

export interface Alert {
  /** The identity of the alert. It stays the same while the alert fires. */
  key: string;
  title: string;
  detail: string;
  severity: AlertSeverity;
}

export interface ConnectorHealth {
  source: string;
  lastStatus: string;
  lastRunAt: string;
  records: number;
  runs7d: number;
  failures7d: number;
}

export interface AlertContext {
  /** The health of every connector, newest run first. */
  connectors: ConnectorHealth[];
  /** The number of jobs waiting in every queue. */
  queueDepth?: Record<string, number>;
  /** The number of failed jobs in every queue. */
  queueFailed?: Record<string, number>;
  /** False when the API did not answer its own health check. */
  apiReachable?: boolean;
  /** How long a connector may stay broken before it counts as an alert. */
  degradedAfterMs?: number;
  /** A queue backlog above this size counts as an alert. */
  queueBacklogLimit?: number;
  /** The moment the rules are evaluated at. */
  now?: number;
}

/** A connector that has not run for a day is broken even if the last run was ok. */
export const DEFAULT_DEGRADED_AFTER_MS = 24 * 60 * 60 * 1000;

/** A backlog of a hundred jobs means the worker cannot keep up. */
export const DEFAULT_QUEUE_BACKLOG_LIMIT = 100;

/** Every alert that the current state of the system produces. */
export function evaluateAlerts(context: AlertContext): Alert[] {
  const now = context.now ?? Date.now();
  const degradedAfter = context.degradedAfterMs ?? DEFAULT_DEGRADED_AFTER_MS;
  const backlogLimit = context.queueBacklogLimit ?? DEFAULT_QUEUE_BACKLOG_LIMIT;
  const alerts: Alert[] = [];

  if (context.apiReachable === false) {
    alerts.push({
      key: "api_down",
      title: "The API does not answer",
      detail: "The health check could not reach the API of the API itself.",
      severity: "critical",
    });
  }

  for (const connector of context.connectors) {
    if (connector.lastStatus === "failed") {
      alerts.push({
        key: `connector_failed:${connector.source}`,
        title: `The connector ${connector.source} failed`,
        detail: `The last run failed (${connector.failures7d} failures in 7 days, last run ${connector.lastRunAt}).`,
        severity: "critical",
      });
    } else if (connector.lastStatus === "degraded") {
      alerts.push({
        key: `connector_degraded:${connector.source}`,
        title: `The connector ${connector.source} is degraded`,
        detail: `The last run was degraded (${connector.failures7d} failures in 7 days, last run ${connector.lastRunAt}).`,
        severity: "warning",
      });
    }

    const silentFor = now - Date.parse(connector.lastRunAt);
    if (Number.isFinite(silentFor) && silentFor > degradedAfter) {
      alerts.push({
        key: `connector_stale:${connector.source}`,
        title: `The connector ${connector.source} is silent`,
        detail: `The last run was ${Math.round(silentFor / 3_600_000)} hours ago.`,
        severity: "warning",
      });
    }
  }

  for (const [queue, failed] of Object.entries(context.queueFailed ?? {})) {
    if (failed > 0) {
      alerts.push({
        key: `queue_failed:${queue}`,
        title: `The queue ${queue} has failed jobs`,
        detail: `${failed} job(s) failed and are waiting for a retry.`,
        severity: "warning",
      });
    }
  }

  for (const [queue, depth] of Object.entries(context.queueDepth ?? {})) {
    if (depth > backlogLimit) {
      alerts.push({
        key: `queue_backlog:${queue}`,
        title: `The queue ${queue} has a backlog`,
        detail: `${depth} job(s) are waiting while the limit is ${backlogLimit}.`,
        severity: "warning",
      });
    }
  }

  return alerts;
}
