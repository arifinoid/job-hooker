/**
 * Application answers (the "answers.json" of the spec).
 *
 * These are the questions ATS forms ask that cannot be derived from the CV:
 * work authorization, notice period, salary expectation, relocation, ...
 *
 * Two rules:
 * - An empty answer stays empty. The autofill never guesses (FR-APPLY).
 * - The schema is the single source of truth for the API, the CLI and the UI.
 */
import { z } from "zod";

export const WORK_AUTHORIZATION_VALUES = ["authorized", "sponsorship", "unknown"] as const;
export const REMOTE_PREFERENCE_VALUES = ["remote", "hybrid", "onsite", "any"] as const;

export const answersSchema = z.object({
  /** May the applicant work in the job's country without a permit? */
  workAuthorization: z.enum(WORK_AUTHORIZATION_VALUES).default("unknown"),
  /** Is a visa/sponsorship available? null = not answered. */
  willingToSponsor: z.boolean().nullable().default(null),
  /** Notice period in days. null = not answered. */
  noticePeriodDays: z.number().int().min(0).max(365).nullable().default(null),
  /** Earliest start date (YYYY-MM-DD). "" = not answered. */
  availableFrom: z
    .string()
    .trim()
    .max(10)
    .refine((v) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v), "availableFrom must be YYYY-MM-DD")
    .default(""),
  /** Free-text salary expectation, e.g. "30-40 juta". */
  salaryExpectation: z.string().trim().max(120).default(""),
  /** Currency of the salary expectation, e.g. "IDR". */
  salaryCurrency: z.string().trim().max(8).default(""),
  /** Work setup preference. */
  remotePreference: z.enum(REMOTE_PREFERENCE_VALUES).default("any"),
  /** Willing to relocate to the job's city. null = not answered. */
  willingToRelocate: z.boolean().nullable().default(null),
  /** Free-text extras, e.g. "Referred by a friend at the company". */
  additionalNotes: z.string().trim().max(2000).default(""),
});

export type ApplicationAnswers = z.infer<typeof answersSchema>;

/** The answer set of a user who has not filled anything in yet. */
export const EMPTY_ANSWERS: ApplicationAnswers = answersSchema.parse({});

/**
 * Parses and normalizes answers. Unknown keys are dropped (the schema is
 * strict about what may be stored) and missing keys fall back to empty values.
 */
export function parseAnswers(input: unknown): ApplicationAnswers {
  return answersSchema.parse(input ?? {});
}

/** True when the answer has no usable value (so autofill must leave it alone). */
export function isAnswerEmpty(key: keyof ApplicationAnswers, value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  if (typeof value === "boolean") return value === false && key === "willingToSponsor";
  return false;
}

/** The answers that actually carry a value, for autofill. */
export function answeredEntries(
  answers: ApplicationAnswers,
): [keyof ApplicationAnswers, string | boolean][] {
  const entries: [keyof ApplicationAnswers, string | boolean][] = [];
  for (const [key, value] of Object.entries(answers) as [
    keyof ApplicationAnswers,
    string | boolean | null,
  ][]) {
    if (isAnswerEmpty(key, value)) continue;
    entries.push([key, value as string | boolean]);
  }
  return entries;
}
