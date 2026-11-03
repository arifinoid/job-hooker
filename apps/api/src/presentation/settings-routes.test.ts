import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "postgres";
import { connectDb, ensureDefaultUser } from "@jh/db";
import app from "./routes";
import { SESSION_COOKIE_NAME } from "./session.ts";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

// The token the suite runs with (scripts/scratch-db.ts sets one). Overriding
// process.env here would race with the tests that prove the auth failures: the
// files run in parallel and share the environment.
const TOKEN = process.env.API_TOKEN ?? "test-token";
const auth = { Authorization: `Bearer ${TOKEN}` };

dbDescribe("settings API", () => {
  let sql: Sql;
  let userId: string;

  beforeAll(async () => {
    sql = await connectDb();
    userId = await ensureDefaultUser(sql, `settings-api-${crypto.randomUUID()}@local`);
  });

  afterAll(async () => {
    if (userId) await sql`DELETE FROM app_user WHERE id = ${userId}`;
    await sql.end({ timeout: 5 });
  });

  it("returns the settings without any secret", async () => {
    const res = await app.request("/api/settings", { headers: auth });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Record<string, unknown> };
    expect(body.data).toHaveProperty("searchDefaults");
    expect(body.data).toHaveProperty("llm");
    expect(body.data).toHaveProperty("hasAlertWebhook");
    expect(JSON.stringify(body)).not.toContain("apiKey");
  });

  it("saves and reloads the settings", async () => {
    const save = await app.request("/api/settings", {
      method: "PUT",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({
        searchDefaults: { keywords: ["backend"], location: "Jakarta", remote: true },
        llm: { provider: "openrouter", model: "some/model" },
      }),
    });
    expect(save.status).toBe(200);

    const reload = await app.request("/api/settings", { headers: auth });
    const body = (await reload.json()) as {
      data: { searchDefaults: { keywords: string[]; location: string; remote: boolean }; llm: { provider: string; model: string } };
    };
    expect(body.data.searchDefaults).toEqual({ keywords: ["backend"], location: "Jakarta", remote: true });
    expect(body.data.llm).toEqual({ provider: "openrouter", model: "some/model" });
  });

  it("stores the blocked portals as bare hosts", async () => {
    const save = await app.request("/api/settings", {
      method: "PUT",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({
        blockedDomains: ["https://www.Lemon.io/jobs", "lemon.io", "toptal.com"],
      }),
    });
    expect(save.status).toBe(200);

    const reload = await app.request("/api/settings", { headers: auth });
    const body = (await reload.json()) as { data: { blockedDomains: string[] } };
    expect(body.data.blockedDomains).toEqual(["lemon.io", "toptal.com"]);
  });

  it("never returns the alert webhook URL", async () => {
    await app.request("/api/settings", {
      method: "PUT",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ alertWebhook: "https://hooks.example.com/secret" }),
    });

    const res = await app.request("/api/settings", { headers: auth });
    const raw = await res.text();
    expect(raw).not.toContain("hooks.example.com");
    const body = JSON.parse(raw) as { data: { hasAlertWebhook: boolean } };
    expect(body.data.hasAlertWebhook).toBe(true);
  });

  it("rejects an invalid payload", async () => {
    const res = await app.request("/api/settings", {
      method: "PUT",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ alertWebhook: "not-a-url" }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects a settings write without a token", async () => {
    // Auth has to be on for this one case. The switch is scoped to the request
    // and restored right after: the test files share the environment.
    const previousDisabled = process.env.AUTH_DISABLED;
    const previousToken = process.env.API_TOKEN;
    process.env.AUTH_DISABLED = "0";
    process.env.API_TOKEN = "settings-auth-test";
    try {
      const res = await app.request("/api/settings", {
        method: "PUT",
        body: JSON.stringify({ llm: { provider: "openai" } }),
      });
      expect(res.status).toBe(401);
    } finally {
      if (previousDisabled === undefined) delete process.env.AUTH_DISABLED;
      else process.env.AUTH_DISABLED = previousDisabled;
      if (previousToken === undefined) delete process.env.API_TOKEN;
      else process.env.API_TOKEN = previousToken;
    }
  });

  it("exchanges a token for a session cookie and accepts it on writes", async () => {
    const login = await app.request("/api/session", {
      method: "POST",
      body: JSON.stringify({ token: TOKEN }),
    });
    expect(login.status).toBe(200);
    const setCookie = login.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(setCookie).toContain("HttpOnly");
    const cookie = setCookie.split(";")[0]!;

    const status = await app.request("/api/session", { headers: { Cookie: cookie } });
    expect(((await status.json()) as { data: { authenticated: boolean } }).data.authenticated).toBe(true);

    const write = await app.request("/api/settings", {
      method: "PUT",
      headers: { Cookie: cookie },
      body: JSON.stringify({ llm: { model: "from-session" } }),
    });
    expect(write.status).toBe(200);
  });

  it("saves and reloads the application answers", async () => {
    const save = await app.request("/api/answers", {
      method: "PUT",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({
        workAuthorization: "sponsorship",
        noticePeriodDays: 30,
        salaryExpectation: "30-40 juta",
        salaryCurrency: "IDR",
        remotePreference: "hybrid",
      }),
    });
    expect(save.status).toBe(200);
    const saved = (await save.json()) as { data: Record<string, unknown> };
    expect(saved.data).toMatchObject({ workAuthorization: "sponsorship", noticePeriodDays: 30 });

    const reload = await app.request("/api/answers", { headers: auth });
    const body = (await reload.json()) as { data: Record<string, unknown> };
    expect(body.data).toMatchObject({ salaryExpectation: "30-40 juta", remotePreference: "hybrid" });
  });

  it("stores the LLM opt-in flag", async () => {
    const save = await app.request("/api/settings", {
      method: "PUT",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ llmEnabled: true }),
    });
    expect(save.status).toBe(200);
    const saved = (await save.json()) as { data: { llmEnabled: boolean } };
    expect(saved.data.llmEnabled).toBe(true);

    const reload = await app.request("/api/settings", { headers: auth });
    const body = (await reload.json()) as { data: { llmEnabled: boolean } };
    expect(body.data.llmEnabled).toBe(true);
  });

  it("rejects an invalid answers payload", async () => {
    const res = await app.request("/api/answers", {
      method: "PUT",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ workAuthorization: "maybe", noticePeriodDays: 900 }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects an unknown answers field instead of resetting the answers", async () => {
    const res = await app.request("/api/answers", {
      method: "PUT",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ not_a_real_key: 42 }),
    });
    expect(res.status).toBe(400);

    const reload = await app.request("/api/answers", { headers: auth });
    const body = (await reload.json()) as { data: Record<string, unknown> };
    expect(body.data).toMatchObject({ salaryExpectation: "30-40 juta" });
  });

  it("keeps the answers that a partial update leaves out", async () => {
    const res = await app.request("/api/answers", {
      method: "PUT",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ remotePreference: "remote" }),
    });
    expect(res.status).toBe(200);

    const reload = await app.request("/api/answers", { headers: auth });
    const body = (await reload.json()) as { data: Record<string, unknown> };
    expect(body.data.remotePreference).toBe("remote");
    expect(body.data.salaryExpectation).toBe("30-40 juta");
    expect(body.data.workAuthorization).toBe("sponsorship");
  });

  it("clears an answer that is explicitly emptied", async () => {
    const res = await app.request("/api/answers", {
      method: "PUT",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ salaryExpectation: "" }),
    });
    expect(res.status).toBe(200);

    const reload = await app.request("/api/answers", { headers: auth });
    const body = (await reload.json()) as { data: Record<string, unknown> };
    expect(body.data.salaryExpectation).toBe("");
    expect(body.data.salaryCurrency).toBe("IDR");
  });

  it("keeps the alert webhook when the write does not mention it", async () => {
    await app.request("/api/settings", {
      method: "PUT",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ alertWebhook: "https://hooks.example.com/secret" }),
    });

    await app.request("/api/settings", {
      method: "PUT",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ llmEnabled: true }),
    });

    const res = await app.request("/api/settings", { headers: auth });
    const body = (await res.json()) as { data: { hasAlertWebhook: boolean } };
    expect(body.data.hasAlertWebhook).toBe(true);
  });

  it("clears the alert webhook on request", async () => {
    await app.request("/api/settings", {
      method: "PUT",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ clearAlertWebhook: true }),
    });

    const res = await app.request("/api/settings", { headers: auth });
    const body = (await res.json()) as { data: { hasAlertWebhook: boolean } };
    expect(body.data.hasAlertWebhook).toBe(false);
  });

  it("rejects a null alert webhook instead of clearing it", async () => {
    const res = await app.request("/api/settings", {
      method: "PUT",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ alertWebhook: null }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects a wrong token on sign in", async () => {
    const res = await app.request("/api/session", {
      method: "POST",
      body: JSON.stringify({ token: "wrong" }),
    });
    expect(res.status).toBe(403);
  });
});
