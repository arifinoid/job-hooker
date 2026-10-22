/**
 * Sending the alerts.
 *
 * The webhook of the user has the priority over the one of the environment:
 * the URL that is stored in the settings is the one the user typed in the web
 * UI. An alert is only sent when it fires for the first time, or when it was
 * silent long enough, so a broken connector does not fill the chat.
 */
import type { Sql } from "@jh/db";
import {
  forgetAlert,
  listAlertStates,
  markAlertSeen,
  markAlertSent,
  sourceHealth,
} from "@jh/db";
import { evaluateAlerts, type Alert, type AlertContext } from "./alerts.ts";

/** An alert that keeps firing is sent again after a day. */
export const DEFAULT_RESEND_AFTER_MS = 24 * 60 * 60 * 1000;

export interface DispatchOptions {
  sql: Sql;
  /** The webhook to send to. Without one the alerts are only collected. */
  webhookUrl?: string | null;
  queueDepth?: Record<string, number>;
  queueFailed?: Record<string, number>;
  apiReachable?: boolean;
  /** How long an alert stays quiet after it was sent. */
  resendAfterMs?: number;
  fetchImpl?: typeof fetch;
  now?: number;
}

export interface DispatchResult {
  /** Every alert that the current state produces. */
  alerts: Alert[];
  /** The keys of the alerts that were sent. */
  sent: string[];
  /** The keys of the alerts that were not sent again. */
  skipped: string[];
  /** The keys of the alerts whose webhook call failed. */
  errors: string[];
  /** True when a webhook was configured. */
  webhook: boolean;
}

/** The webhook of the user, or the one of the environment as a fallback. */
export async function resolveWebhook(
  sql: Sql,
  env: Record<string, string | undefined> = process.env,
): Promise<string | null> {
  const rows = await sql`
    SELECT alert_webhook FROM user_settings
    WHERE alert_webhook IS NOT NULL AND alert_webhook <> ''
    ORDER BY updated_at DESC LIMIT 1`;
  const stored = rows[0]?.alert_webhook;
  if (typeof stored === "string" && stored.length > 0) return stored;
  return env.SLACK_WEBHOOK ?? env.GENERIC_WEBHOOK ?? null;
}

/** The message of an alert, in the shape a Slack webhook expects. */
export function alertPayload(alert: Alert): { text: string; blocks: unknown[] } {
  const icon = alert.severity === "critical" ? "🚨" : "⚠️";
  return {
    text: `${icon} ${alert.title} — ${alert.detail}`,
    blocks: [
      {
        type: "section",
        text: { type: "mrkdwn", text: `${icon} *${alert.title}*\n${alert.detail}` },
      },
    ],
  };
}

/** Sends one alert. Returns false when the webhook refused it. */
export async function sendAlert(
  webhookUrl: string,
  alert: Alert,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const response = await fetchImpl(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(alertPayload(alert)),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Collects the alerts of the current state and sends the ones that are not
 * sent yet. The state of every alert is kept in the database, so a run that
 * follows another one does not repeat the message.
 */
export async function dispatchAlerts(options: DispatchOptions): Promise<DispatchResult> {
  const { sql } = options;
  const now = options.now ?? Date.now();
  const resendAfter = options.resendAfterMs ?? DEFAULT_RESEND_AFTER_MS;

  const context: AlertContext = {
    connectors: await sourceHealth(sql),
    queueDepth: options.queueDepth,
    queueFailed: options.queueFailed,
    apiReachable: options.apiReachable,
    now,
  };
  const alerts = evaluateAlerts(context);

  const states = new Map((await listAlertStates(sql)).map((state) => [state.key, state]));
  const firing = new Set(alerts.map((alert) => alert.key));
  for (const key of states.keys()) {
    if (!firing.has(key)) await forgetAlert(sql, key);
  }

  const webhook = options.webhookUrl ?? null;
  const sent: string[] = [];
  const skipped: string[] = [];
  const errors: string[] = [];

  for (const alert of alerts) {
    await markAlertSeen(sql, alert.key);
    const lastSent = states.get(alert.key)?.lastSentAt?.getTime() ?? 0;
    if (lastSent > 0 && now - lastSent < resendAfter) {
      skipped.push(alert.key);
      continue;
    }
    if (!webhook) {
      skipped.push(alert.key);
      continue;
    }
    const ok = await sendAlert(webhook, alert, options.fetchImpl ?? fetch);
    if (ok) {
      sent.push(alert.key);
      await markAlertSent(sql, alert.key);
    } else {
      errors.push(alert.key);
    }
  }

  return { alerts, sent, skipped, errors, webhook: Boolean(webhook) };
}
