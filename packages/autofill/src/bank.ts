/**
 * Matching a form question to a stored answer (JH-089).
 *
 * Only an exact match fills a field. ATS labels differ by punctuation and a
 * trailing asterisk, so both sides are normalized first; anything less than
 * exact is left empty. A wrong answer to "authorized to work in the United
 * States?" is worse than an empty one, and the form is reviewed before it is
 * sent anyway.
 */
import { normalizeQuestion } from "@jh/core";

export type BankScope = "generic" | "company";

export interface BankAnswer {
  id: string;
  question: string;
  answer: string;
  scope: BankScope;
  /** Company the answer was written for; "" for a generic answer. */
  company: string;
}

/**
 * The stored answer for this question, or null.
 *
 * A `company` answer only matches when the posting belongs to that company:
 * the question often names the company ("Have you ever worked for Figma
 * before?"), so its answer must not travel to another one.
 */
export function matchBankAnswer(
  question: string,
  bank: readonly BankAnswer[],
  company?: string | null,
): BankAnswer | null {
  const key = normalizeQuestion(question);
  if (!key) return null;
  const wantedCompany = normalizeQuestion(company ?? "");

  for (const entry of bank) {
    if (!entry.answer.trim()) continue;
    if (normalizeQuestion(entry.question) !== key) continue;
    if (entry.scope === "company" && normalizeQuestion(entry.company) !== wantedCompany) continue;
    return entry;
  }
  return null;
}
