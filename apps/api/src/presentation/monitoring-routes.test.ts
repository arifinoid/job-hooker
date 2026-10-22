import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "postgres";
import { connectDb } from "@jh/db";
import app from "./routes";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

dbDescribe("monitoring API", () => {
  let sql: Sql;

  beforeAll(async () => {
    sql = await connectDb();
  });

  afterAll(async () => {
    if (sql) await sql.end({ timeout: 5 });
  });

  it("returns the alerts of the current state", async () => {
    const res = await app.request("/api/alerts");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { alerts: { key: string; severity: string }[]; webhookConfigured: boolean };
    };
    expect(Array.isArray(body.data.alerts)).toBe(true);
    expect(typeof body.data.webhookConfigured).toBe("boolean");
  });

  it("exposes the metrics of the connectors, the queues and the cache", async () => {
    const res = await app.request("/metrics");
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("jobhooker_http_requests_total");
    expect(body).toContain("jobhooker_connector_last_run_timestamp_seconds");
    expect(body).toContain("jobhooker_queue_depth");
    expect(body).toContain("jobhooker_llm_cache_hits_total");
  });
});
