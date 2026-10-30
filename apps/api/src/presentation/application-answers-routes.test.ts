import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "postgres";
import { connectDb, persistJob } from "@jh/db";
import { normalizeJob } from "@jh/core";
import { createApplication } from "@jh/tracking";
import app from "./routes";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

const TOKEN = "application-answers-test-token";
const auth = { Authorization: `Bearer ${TOKEN}` };

dbDescribe("application answers API", () => {
  let sql: Sql;
  let jobId: string;
  let applicationId: string;
  let previousToken: string | undefined;
  let previousDisabled: string | undefined;

  beforeAll(async () => {
    sql = await connectDb();
    previousToken = process.env.API_TOKEN;
    previousDisabled = process.env.AUTH_DISABLED;
    process.env.API_TOKEN = TOKEN;
    process.env.AUTH_DISABLED = "0";

    const sourceJobId = `answers-${crypto.randomUUID()}`;
    await persistJob(
      sql,
      normalizeJob({
        source: "sample",
        sourceJobId,
        url: "https://example.com/answers",
        title: "Backend Engineer",
        company: "Answers Co",
        location: "Jakarta",
      }),
    );
    const rows = await sql`
      SELECT job_id FROM job_source WHERE source = 'sample' AND source_job_id = ${sourceJobId}`;
    jobId = rows[0]!.job_id as string;

    const created = await createApplication(sql, { jobId, channel: "url" });
    applicationId = created.applicationId;
  });

  afterAll(async () => {
    if (previousToken === undefined) delete process.env.API_TOKEN;
    else process.env.API_TOKEN = previousToken;
    if (previousDisabled === undefined) delete process.env.AUTH_DISABLED;
    else process.env.AUTH_DISABLED = previousDisabled;
    if (sql) {
      if (applicationId) await sql`DELETE FROM application WHERE id = ${applicationId}`;
      if (jobId) await sql`DELETE FROM job WHERE id = ${jobId}`;
      await sql`DELETE FROM company WHERE name_norm = 'answers co'`;
      await sql.end({ timeout: 5 });
    }
  });

  it("stores answers on the application, not in the global settings", async () => {
    const note = `per-application note ${crypto.randomUUID()}`;
    const save = await app.request(`/api/applications/${applicationId}/answers`, {
      method: "PUT",
      headers: auth,
      body: JSON.stringify({ noticePeriodDays: 45, additionalNotes: note }),
    });
    expect(save.status).toBe(200);
    const saved = (await save.json()) as {
      data: { answers: Record<string, unknown>; overridden: boolean };
    };
    expect(saved.data.answers.noticePeriodDays).toBe(45);
    expect(saved.data.answers.additionalNotes).toBe(note);
    expect(saved.data.overridden).toBe(true);

    // Stored on the application row itself.
    const rows = await sql`SELECT answers FROM application WHERE id = ${applicationId}`;
    expect((rows[0]!.answers as Record<string, unknown>).noticePeriodDays).toBe(45);

    // And the global answers never learn about it.
    const global = await app.request("/api/answers", { headers: auth });
    const globalBody = (await global.json()) as { data: Record<string, unknown> };
    expect(globalBody.data.additionalNotes).not.toBe(note);
  });

  it("reloads the answers of the application", async () => {
    const res = await app.request(`/api/applications/${applicationId}/answers`, { headers: auth });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { answers: Record<string, unknown> } };
    expect(body.data.answers.noticePeriodDays).toBe(45);
  });

  it("keeps the answers a partial update leaves out", async () => {
    const res = await app.request(`/api/applications/${applicationId}/answers`, {
      method: "PUT",
      headers: auth,
      body: JSON.stringify({ remotePreference: "remote" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { answers: Record<string, unknown> } };
    expect(body.data.answers.remotePreference).toBe("remote");
    expect(body.data.answers.noticePeriodDays).toBe(45);
  });

  it("rejects an unknown field instead of storing it", async () => {
    const res = await app.request(`/api/applications/${applicationId}/answers`, {
      method: "PUT",
      headers: auth,
      body: JSON.stringify({ not_a_real_key: 42 }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 404 for an application that does not exist", async () => {
    const missing = crypto.randomUUID();
    const get = await app.request(`/api/applications/${missing}/answers`, { headers: auth });
    expect(get.status).toBe(404);
    const put = await app.request(`/api/applications/${missing}/answers`, {
      method: "PUT",
      headers: auth,
      body: JSON.stringify({ noticePeriodDays: 10 }),
    });
    expect(put.status).toBe(404);
  });
});
