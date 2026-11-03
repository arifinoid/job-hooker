import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "postgres";
import {
  bankAnswersFor,
  connectDb,
  deleteAnswerBankEntry,
  ensureDefaultUser,
  listAnswerBank,
  saveAnswerBankEntry,
  touchAnswerBank,
} from "./index";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

dbDescribe("answer bank", () => {
  let sql: Sql;
  let userId: string;

  beforeAll(async () => {
    sql = await connectDb();
    userId = await ensureDefaultUser(sql, `bank-${crypto.randomUUID()}@local`);
  });

  afterAll(async () => {
    if (userId) await sql`DELETE FROM app_user WHERE id = ${userId}`;
    await sql.end({ timeout: 5 });
  });

  it("stores a question and its answer", async () => {
    const saved = await saveAnswerBankEntry(sql, userId, {
      question: "How did you hear about us?",
      answer: "LinkedIn",
    });

    expect(saved.scope).toBe("generic");
    expect(saved.company).toBe("");
    expect(saved.useCount).toBe(0);

    const list = await listAnswerBank(sql, userId);
    expect(list.map((entry) => entry.question)).toContain("How did you hear about us?");
  });

  it("treats the same question with different punctuation as one entry", async () => {
    await saveAnswerBankEntry(sql, userId, {
      question: "Do you require sponsorship?",
      answer: "No",
    });
    await saveAnswerBankEntry(sql, userId, {
      question: "Do you require sponsorship? *",
      answer: "No, I do not",
    });

    const list = await listAnswerBank(sql, userId);
    const matches = list.filter((entry) => /sponsorship/i.test(entry.question));
    expect(matches).toHaveLength(1);
    expect(matches[0]!.answer).toBe("No, I do not");
  });

  it("keeps a company answer apart from the generic one", async () => {
    const generic = await saveAnswerBankEntry(sql, userId, {
      question: "Have you ever worked for Figma before?",
      answer: "No",
    });
    const scoped = await saveAnswerBankEntry(sql, userId, {
      question: "Have you ever worked for Figma before?",
      answer: "Yes, 2019-2021",
      scope: "company",
      company: "Figma",
    });

    expect(scoped.id).not.toBe(generic.id);
    expect(scoped.scope).toBe("company");
    expect(scoped.company).toBe("Figma");
  });

  it("refuses a company answer without a company", async () => {
    await expect(
      saveAnswerBankEntry(sql, userId, {
        question: "Have you worked here before?",
        answer: "No",
        scope: "company",
      }),
    ).rejects.toThrow(/needs a company/);
  });

  it("hands the filler only what it needs", async () => {
    const answers = await bankAnswersFor(sql, userId);
    const entry = answers.find((item) => item.question === "How did you hear about us?");
    expect(entry).toEqual({
      id: entry!.id,
      question: "How did you hear about us?",
      answer: "LinkedIn",
      scope: "generic",
      company: "",
    });
  });

  it("counts the times an answer was used", async () => {
    const entry = (await listAnswerBank(sql, userId)).find(
      (item) => item.question === "How did you hear about us?",
    )!;
    // One increment per form that used it, not per mention in the list.
    await touchAnswerBank(sql, userId, [entry.id]);
    await touchAnswerBank(sql, userId, [entry.id]);

    const after = (await listAnswerBank(sql, userId)).find((item) => item.id === entry.id)!;
    expect(after.useCount).toBe(2);
    expect(after.lastUsedAt).not.toBeNull();
  });

  it("deletes only an entry that belongs to this user", async () => {
    const other = await ensureDefaultUser(sql, `bank-other-${crypto.randomUUID()}@local`);
    try {
      const entry = await saveAnswerBankEntry(sql, userId, {
        question: "What is your notice period?",
        answer: "30 days",
      });

      expect(await deleteAnswerBankEntry(sql, other, entry.id)).toBe(false);
      expect(await deleteAnswerBankEntry(sql, userId, entry.id)).toBe(true);
      expect((await listAnswerBank(sql, userId)).some((item) => item.id === entry.id)).toBe(false);
    } finally {
      await sql`DELETE FROM app_user WHERE id = ${other}`;
    }
  });

  it("rejects an empty question or answer", async () => {
    await expect(
      saveAnswerBankEntry(sql, userId, { question: "   ", answer: "x" }),
    ).rejects.toThrow(/question/);
    await expect(
      saveAnswerBankEntry(sql, userId, { question: "Anything?", answer: "  " }),
    ).rejects.toThrow(/answer/);
  });
});
