/**
 * The state of the alerts.
 *
 * The health check runs every few minutes. An alert that keeps firing must not
 * be sent on every run, so the moment it was last sent is stored here. When an
 * alert resolves its state is deleted, so the next occurrence is sent again.
 */
import type { Sql } from "postgres";

export interface AlertState {
  key: string;
  firstSeenAt: Date;
  lastSentAt: Date | null;
}

/** The state of every alert that is known. */
export async function listAlertStates(sql: Sql): Promise<AlertState[]> {
  const rows = await sql`
    SELECT key, first_seen_at, last_sent_at FROM alert_state ORDER BY key`;
  return rows.map((row) => ({
    key: row.key as string,
    firstSeenAt: row.first_seen_at as Date,
    lastSentAt: (row.last_sent_at as Date | null) ?? null,
  }));
}

/** Records that an alert is firing. It does not send anything yet. */
export async function markAlertSeen(sql: Sql, key: string): Promise<void> {
  await sql`
    INSERT INTO alert_state (key) VALUES (${key})
    ON CONFLICT (key) DO UPDATE SET updated_at = now()`;
}

/** Records that an alert was sent to the webhook. */
export async function markAlertSent(sql: Sql, key: string): Promise<void> {
  await sql`
    INSERT INTO alert_state (key, last_sent_at) VALUES (${key}, now())
    ON CONFLICT (key) DO UPDATE SET last_sent_at = now(), updated_at = now()`;
}

/** Forgets an alert that no longer fires. */
export async function forgetAlert(sql: Sql, key: string): Promise<void> {
  await sql`DELETE FROM alert_state WHERE key = ${key}`;
}
