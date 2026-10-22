import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { connectDb, listAlertStates, type Sql } from "@jh/db";
import { dispatchAlerts, resolveWebhook } from "./dispatch.ts";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

interface Call {
  url: string;
  body: unknown;
}

function fakeWebhook(calls: Call[], ok = true) {
  return (async (_url: string, init?: RequestInit) => {
    calls.push({ url: _url, body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response("", { status: ok ? 200 : 500 });
  }) as unknown as typeof fetch;
}

dbDescribe("dispatching the alerts", () => {
  let sql: Sql;
  const calls: Call[] = [];

  beforeAll(async () => {
    sql = await connectDb();
    await sql`DELETE FROM alert_state`;
    await sql`
      INSERT INTO connector_run (source, status, started_at, finished_at, records)
      VALUES ('glints', 'failed', now() - interval '1 hour', now(), 0)`;
  });

  afterAll(async () => {
    if (sql) {
      await sql`DELETE FROM connector_run WHERE source = 'glints'`;
      await sql`DELETE FROM alert_state`;
      await sql.end({ timeout: 5 });
    }
  });

  it("sends an alert once and keeps quiet while it fires", async () => {
    calls.length = 0;
    const first = await dispatchAlerts({
      sql,
      webhookUrl: "https://hooks.example.com/secret",
      fetchImpl: fakeWebhook(calls),
    });
    expect(first.sent).toContain("connector_failed:glints");
    expect(calls.length).toBeGreaterThan(0);

    const second = await dispatchAlerts({
      sql,
      webhookUrl: "https://hooks.example.com/secret",
      fetchImpl: fakeWebhook(calls),
    });
    expect(second.sent).toEqual([]);
    expect(second.skipped).toContain("connector_failed:glints");
    expect(calls.length).toBe(first.sent.length);
  });

  it("keeps an alert that the webhook refused", async () => {
    await sql`DELETE FROM alert_state`;
    calls.length = 0;
    const result = await dispatchAlerts({
      sql,
      webhookUrl: "https://hooks.example.com/secret",
      fetchImpl: fakeWebhook(calls, false),
    });
    expect(result.errors).toContain("connector_failed:glints");
    expect(result.sent).toEqual([]);

    const states = await listAlertStates(sql);
    const state = states.find((s) => s.key === "connector_failed:glints");
    expect(state?.lastSentAt).toBeNull();
  });

  it("collects the alerts without a webhook", async () => {
    await sql`DELETE FROM alert_state`;
    calls.length = 0;
    const result = await dispatchAlerts({ sql, webhookUrl: null, fetchImpl: fakeWebhook(calls) });
    expect(result.webhook).toBe(false);
    expect(result.alerts.length).toBeGreaterThan(0);
    expect(calls.length).toBe(0);
  });

  it("sends the alert again after it was resolved", async () => {
    await sql`DELETE FROM alert_state`;
    calls.length = 0;
    const first = await dispatchAlerts({
      sql,
      webhookUrl: "https://hooks.example.com/secret",
      fetchImpl: fakeWebhook(calls),
    });
    expect(first.sent).toContain("connector_failed:glints");

    // The connector runs fine again: the alert is not firing anymore.
    await sql`UPDATE connector_run SET status = 'ok' WHERE source = 'glints'`;
    const quiet = await dispatchAlerts({
      sql,
      webhookUrl: "https://hooks.example.com/secret",
      fetchImpl: fakeWebhook(calls),
    });
    expect(quiet.sent).toEqual([]);

    // And it fails again: the alert is new, so it is sent again.
    await sql`UPDATE connector_run SET status = 'failed' WHERE source = 'glints'`;
    const again = await dispatchAlerts({
      sql,
      webhookUrl: "https://hooks.example.com/secret",
      fetchImpl: fakeWebhook(calls),
    });
    expect(again.sent).toContain("connector_failed:glints");
  });

  it("prefers the webhook of the user over the one of the environment", async () => {
    const rows = await sql`SELECT user_id FROM user_settings LIMIT 1`;
    const userId = rows[0]?.user_id as string | undefined;
    if (!userId) return;

    await sql`UPDATE user_settings SET alert_webhook = 'https://hooks.example.com/stored' WHERE user_id = ${userId}`;
    const resolved = await resolveWebhook(sql, { SLACK_WEBHOOK: "https://hooks.example.com/env" });
    expect(resolved).toBe("https://hooks.example.com/stored");

    await sql`UPDATE user_settings SET alert_webhook = NULL WHERE user_id = ${userId}`;
    const fallback = await resolveWebhook(sql, { SLACK_WEBHOOK: "https://hooks.example.com/env" });
    expect(fallback).toBe("https://hooks.example.com/env");
  });
});
