import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "postgres";
import { connectDb, ensureDefaultUser } from "@jh/db";
import app from "./routes";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

// The token the suite runs with (scripts/scratch-db.ts sets one). Overriding
// process.env here would race with the tests that prove the auth failures.
const TOKEN = process.env.API_TOKEN ?? "test-token";
const auth = { Authorization: `Bearer ${TOKEN}` };

dbDescribe("answer bank API", () => {
  let sql: Sql;

  beforeAll(async () => {
    sql = await connectDb();
  });

  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  const post = (body: unknown) =>
    app.request("/api/answer-bank", {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(body),
    });

  it("lists the bank and stores a question with its answer", async () => {
    const listed = await app.request("/api/answer-bank", { headers: auth });
    expect(listed.status).toBe(200);
    const before = (await listed.json()) as { data: unknown[] };
    expect(Array.isArray(before.data)).toBe(true);

    const save = await post({ question: "How did you hear about us?", answer: "LinkedIn" });
    expect(save.status).toBe(200);
    const saved = (await save.json()) as { data: { id: string; scope: string } };
    expect(saved.data.scope).toBe("generic");

    const list = (await (await app.request("/api/answer-bank", { headers: auth })).json()) as {
      data: { question: string; answer: string }[];
    };
    expect(list.data).toContainEqual(
      expect.objectContaining({ question: "How did you hear about us?", answer: "LinkedIn" }),
    );
  });

  it("replaces the answer of the same question instead of duplicating it", async () => {
    await post({ question: "Do you require sponsorship?", answer: "No" });
    await post({ question: "Do you require sponsorship? *", answer: "No, I do not" });

    const list = (await (await app.request("/api/answer-bank", { headers: auth })).json()) as {
      data: { question: string; answer: string }[];
    };
    const matches = list.data.filter((entry) => /sponsorship/i.test(entry.question));
    expect(matches).toHaveLength(1);
    expect(matches[0]!.answer).toBe("No, I do not");
  });

  it("stores a company-scoped answer and rejects one without a company", async () => {
    const scoped = await post({
      question: "Have you ever worked for Figma before?",
      answer: "No",
      scope: "company",
      company: "Figma",
    });
    expect(scoped.status).toBe(200);
    const body = (await scoped.json()) as { data: { scope: string; company: string } };
    expect(body.data).toMatchObject({ scope: "company", company: "Figma" });

    const missing = await post({
      question: "Have you worked here before?",
      answer: "No",
      scope: "company",
    });
    expect(missing.status).toBe(400);
  });

  it("rejects an empty question and a malformed body", async () => {
    expect((await post({ question: "  ", answer: "x" })).status).toBe(400);
    expect((await post({ question: "Anything?", answer: "" })).status).toBe(400);

    const bad = await app.request("/api/answer-bank", {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: "not json",
    });
    expect(bad.status).toBe(400);
  });

  it("deletes an entry and reports an unknown id as not found", async () => {
    const save = await post({ question: "What is your notice period?", answer: "30 days" });
    const { data } = (await save.json()) as { data: { id: string } };

    const deleted = await app.request(`/api/answer-bank/${data.id}`, {
      method: "DELETE",
      headers: auth,
    });
    expect(deleted.status).toBe(200);

    const again = await app.request(`/api/answer-bank/${data.id}`, {
      method: "DELETE",
      headers: auth,
    });
    expect(again.status).toBe(404);
  });
});
