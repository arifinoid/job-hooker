/**
 * The answer bank: reusable answers to the questions an ATS form asks that the
 * CV cannot answer (JH-089).
 *
 * One row per question, deduped on the normalized wording. `scope` says how far
 * an answer may travel — a `generic` answer is used on any posting, a
 * `company` answer only on that company's postings.
 */
import type { Sql } from "postgres";
import { normalizeQuestion } from "@jh/core";

export type AnswerBankScope = "generic" | "company";

export interface AnswerBankEntry {
  id: string;
  question: string;
  answer: string;
  scope: AnswerBankScope;
  /** Company the answer was written for; "" for a generic answer. */
  company: string;
  useCount: number;
  lastUsedAt: string | null;
  updatedAt: string;
}

/** The part of an entry the filler needs. */
export interface BankAnswer {
  id: string;
  question: string;
  answer: string;
  scope: AnswerBankScope;
  company: string;
}

interface Row {
  id: string;
  question: string;
  answer: string;
  scope: string;
  company: string;
  use_count: number;
  last_used_at: Date | null;
  updated_at: Date;
}

const SELECT = `
  SELECT id, question, answer, scope, company, use_count, last_used_at, updated_at
  FROM answer_bank`;

function toEntry(row: Row): AnswerBankEntry {
  return {
    id: row.id,
    question: row.question,
    answer: row.answer,
    scope: row.scope === "company" ? "company" : "generic",
    company: row.company,
    useCount: Number(row.use_count),
    lastUsedAt: row.last_used_at ? row.last_used_at.toISOString() : null,
    updatedAt: row.updated_at.toISOString(),
  };
}

/** Every stored answer of one user, newest edit first. */
export async function listAnswerBank(sql: Sql, userId: string): Promise<AnswerBankEntry[]> {
  const rows = await sql.unsafe<Row[]>(`${SELECT} WHERE user_id = $1 ORDER BY updated_at DESC`, [
    userId,
  ]);
  return rows.map(toEntry);
}

/** The answers a filler may use, without the bookkeeping columns. */
export async function bankAnswersFor(sql: Sql, userId: string): Promise<BankAnswer[]> {
  const rows = await sql.unsafe<Row[]>(`${SELECT} WHERE user_id = $1 ORDER BY updated_at DESC`, [
    userId,
  ]);
  return rows.map((row) => ({
    id: row.id,
    question: row.question,
    answer: row.answer,
    scope: row.scope === "company" ? "company" : "generic",
    company: row.company,
  }));
}

export interface SaveAnswerBankInput {
  question: string;
  answer: string;
  scope?: AnswerBankScope;
  /** Required when scope is `company`; ignored otherwise. */
  company?: string | null;
}

/**
 * Adds an answer, or replaces the answer of the same question. The wording is
 * normalized first, so "Do you require sponsorship?" and "Do you require
 * sponsorship? *" are one entry.
 */
export async function saveAnswerBankEntry(
  sql: Sql,
  userId: string,
  input: SaveAnswerBankInput,
): Promise<AnswerBankEntry> {
  const question = input.question.trim();
  const answer = input.answer.trim();
  const questionNorm = normalizeQuestion(question);
  if (!question || !questionNorm) throw new Error("The question cannot be empty");
  if (!answer) throw new Error("The answer cannot be empty");

  const scope: AnswerBankScope = input.scope === "company" ? "company" : "generic";
  const company = scope === "company" ? (input.company ?? "").trim() : "";
  if (scope === "company" && !company) {
    throw new Error("A company-scoped answer needs a company");
  }

  const rows = await sql<Row[]>`
    INSERT INTO answer_bank (user_id, question, question_norm, answer, scope, company)
    VALUES (${userId}, ${question}, ${questionNorm}, ${answer}, ${scope}, ${company})
    ON CONFLICT (user_id, question_norm, scope, company) DO UPDATE SET
      question = EXCLUDED.question,
      answer = EXCLUDED.answer,
      updated_at = now()
    RETURNING id, question, answer, scope, company, use_count, last_used_at, updated_at`;
  return toEntry(rows[0]!);
}

/** Removes one entry of this user. False when the id is not theirs. */
export async function deleteAnswerBankEntry(
  sql: Sql,
  userId: string,
  id: string,
): Promise<boolean> {
  const rows = await sql`
    DELETE FROM answer_bank WHERE id = ${id} AND user_id = ${userId} RETURNING id`;
  return rows.length > 0;
}

/**
 * Records that the filler used these answers. Bookkeeping only: a failure here
 * must never fail the run, so callers ignore the result.
 */
export async function touchAnswerBank(
  sql: Sql,
  userId: string,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  await sql`
    UPDATE answer_bank
    SET use_count = use_count + 1, last_used_at = now()
    WHERE user_id = ${userId} AND id = ANY(${ids as string[]})`;
}
