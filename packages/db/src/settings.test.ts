import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "postgres";
import { connectDb, ensureDefaultUser, getUserSettings, saveUserSettings } from "./index";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

dbDescribe("user settings", () => {
  let sql: Sql;
  let userId: string;

  beforeAll(async () => {
    sql = await connectDb();
    userId = await ensureDefaultUser(sql, `settings-${crypto.randomUUID()}@local`);
  });

  afterAll(async () => {
    if (userId) await sql`DELETE FROM app_user WHERE id = ${userId}`;
    await sql.end({ timeout: 5 });
  });

  it("returns the defaults for a user without stored settings", async () => {
    const settings = await getUserSettings(sql, userId);
    expect(settings.searchDefaults).toEqual({ keywords: [], location: "", remote: false });
    expect(settings.llm).toEqual({ provider: "nvidia", model: "" });
    expect(settings.hasAlertWebhook).toBe(false);
  });

  it("stores search defaults and the LLM config", async () => {
    const saved = await saveUserSettings(sql, userId, {
      searchDefaults: { keywords: ["backend", "remote"], location: "Jakarta", remote: true },
      llm: { provider: "openrouter", model: "some/model" },
    });

    expect(saved.searchDefaults).toEqual({
      keywords: ["backend", "remote"],
      location: "Jakarta",
      remote: true,
    });
    expect(saved.llm).toEqual({ provider: "openrouter", model: "some/model" });

    const reloaded = await getUserSettings(sql, userId);
    expect(reloaded.searchDefaults.keywords).toEqual(["backend", "remote"]);
    expect(reloaded.llm.provider).toBe("openrouter");
  });

  it("keeps the webhook write-only and reports only whether it is set", async () => {
    await saveUserSettings(sql, userId, { alertWebhook: "https://hooks.example.com/secret" });
    const stored = await getUserSettings(sql, userId);
    expect(stored.hasAlertWebhook).toBe(true);
    expect(JSON.stringify(stored)).not.toContain("hooks.example.com");

    await saveUserSettings(sql, userId, { alertWebhook: null });
    expect((await getUserSettings(sql, userId)).hasAlertWebhook).toBe(false);
  });

  it("stores the application answers next to the other settings", async () => {
    await saveUserSettings(sql, userId, {
      answers: { workAuthorization: "authorized", noticePeriodDays: 30 },
    });

    const reloaded = await getUserSettings(sql, userId);
    expect(reloaded.answers).toMatchObject({ workAuthorization: "authorized", noticePeriodDays: 30 });

    await saveUserSettings(sql, userId, { llm: { model: "some/model" } });
    expect((await getUserSettings(sql, userId)).answers).toMatchObject({
      workAuthorization: "authorized",
    });
  });

  it("stores the LLM opt-in and defaults to off", async () => {
    const fresh = await ensureDefaultUser(sql, `optin-${crypto.randomUUID()}@local`);
    try {
      const before = await getUserSettings(sql, fresh);
      expect(before.llmEnabled).toBe(false);

      await saveUserSettings(sql, fresh, { llmEnabled: true });
      expect((await getUserSettings(sql, fresh)).llmEnabled).toBe(true);

      await saveUserSettings(sql, fresh, { llmEnabled: false });
      expect((await getUserSettings(sql, fresh)).llmEnabled).toBe(false);
    } finally {
      await sql`DELETE FROM app_user WHERE id = ${fresh}`;
    }
  });

  it("merges a partial update without dropping other fields", async () => {
    await saveUserSettings(sql, userId, {
      searchDefaults: { keywords: ["frontend"], location: "Dubai", remote: false },
    });
    const updated = await saveUserSettings(sql, userId, { llm: { model: "new-model" } });

    expect(updated.searchDefaults.keywords).toEqual(["frontend"]);
    expect(updated.searchDefaults.location).toBe("Dubai");
    expect(updated.llm.model).toBe("new-model");
    expect(updated.llm.provider).toBe("openrouter");
  });
});
