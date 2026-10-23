import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "@jh/db";
import { ensureDefaultUser, exportUserData } from "@jh/db";
import app from "./routes";
import { closeSql, getSql } from "../infrastructure/db";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;
const auth = { Authorization: "Bearer test-token" };

dbDescribe("Privacy API routes", () => {
  let sql: Sql;
  let userId: string;
  let previousToken: string | undefined;
  let previousDisabled: string | undefined;

  beforeAll(async () => {
    sql = getSql();
    userId = await ensureDefaultUser(sql);
    // The deleting routes are mutations, so they need a token. The .env of a
    // dev machine can turn the authentication off, so it is forced on here.
    previousToken = process.env.API_TOKEN;
    previousDisabled = process.env.AUTH_DISABLED;
    process.env.API_TOKEN = "test-token";
    process.env.AUTH_DISABLED = "0";
  });

  afterAll(async () => {
    if (previousToken === undefined) delete process.env.API_TOKEN;
    else process.env.API_TOKEN = previousToken;
    if (previousDisabled === undefined) delete process.env.AUTH_DISABLED;
    else process.env.AUTH_DISABLED = previousDisabled;
    await closeSql();
  });

  it("returns the retention policy", async () => {
    const res = await app.request("/api/privacy/policy");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        table: string;
        purpose: string;
        ttlDays: number | null;
        reason: string;
        personal: boolean;
      }[];
    };
    const tables = body.data.map((rule) => rule.table);
    expect(tables).toContain("master_cv");
    expect(tables).toContain("application");
    expect(tables).toContain("llm_cache");

    const master = body.data.find((rule) => rule.table === "master_cv")!;
    // The personal data of the user never expires on a timer.
    expect(master.ttlDays).toBeNull();
    expect(master.personal).toBe(true);
    expect(master.purpose.length).toBeGreaterThan(0);
  });

  it("exports the data of the current user", async () => {
    const res = await app.request("/api/privacy/export", { headers: auth });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        exportedAt: string;
        user: { id: string; email: string | null };
        masterCvs: unknown[];
        applications: unknown[];
        outcomes: unknown[];
      };
    };
    expect(typeof body.data.exportedAt).toBe("string");
    expect(body.data.user.id).toBe(userId);
    expect(Array.isArray(body.data.masterCvs)).toBe(true);
    expect(Array.isArray(body.data.applications)).toBe(true);
    expect(Array.isArray(body.data.outcomes)).toBe(true);
  });

  it("refuses to delete the data without a token", async () => {
    const res = await app.request("/api/privacy/data", { method: "DELETE" });
    expect(res.status).toBe(401);
  });

  it("removes the personal data of the current user", async () => {
    const before = await exportUserData(sql, userId);
    if (before.masterCvs.length > 0) {
      // A dev machine can hold the CV of the person using it, and that data
      // is not ours to delete. The deletion itself is covered by the test of
      // the data layer (packages/db/src/privacy.test.ts).
      console.warn(
        "Skipping the destructive privacy test: the default user already has data.",
      );
      return;
    }

    const res = await app.request("/api/privacy/data", {
      method: "DELETE",
      headers: auth,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { tables: Record<string, number>; accountDeleted: boolean };
    };
    expect(body.data.accountDeleted).toBe(false);
    expect(body.data.tables["master_cv"]).toBe(0);

    // The account is still there after the data was removed.
    const users = await sql`SELECT id FROM app_user WHERE id = ${userId}`;
    expect(users.length).toBe(1);
  });
});
