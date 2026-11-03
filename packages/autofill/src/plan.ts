/**
 * The autofill plan: what to write into which form field.
 *
 * This is a pure function so it can be tested against HTML fixtures without a
 * browser (FR-APPLY: "ada test dengan HTML fixture form").
 */
import { isSensitiveField, isSubmitControl, matchFieldKey, type FieldKey } from "./fields.ts";
import { matchBankAnswer, type BankAnswer } from "./bank.ts";
import type { FieldValues } from "./values.ts";

export interface FormField {
  /** A stable handle for the field (name, id, or a generated one). */
  handle: string;
  /** The text used for matching: label + name + placeholder. */
  text: string;
  /**
   * The label alone. The answer bank matches on this, because `text` also
   * carries the input's name and id ("question_1234567"), which would make an
   * exact match against a stored question impossible.
   */
  label?: string;
  type: string;
  /** File inputs need a file, not a value. */
  isFile?: boolean;
}

export type FillAction =
  | "fill"
  | "upload"
  | "skip-no-value"
  | "skip-unknown"
  | "skip-sensitive"
  | "skip-submit";

export interface FillPlanEntry {
  handle: string;
  key: FieldKey | null;
  action: FillAction;
  value?: string;
  /** The original text of the field, for the report. */
  text: string;
  /** Where the value came from: a CV/answers field or the answer bank. */
  source?: "field" | "bank";
  /** The bank entry that answered this field, when `source` is "bank". */
  bankId?: string;
}

export interface FillPlan {
  entries: FillPlanEntry[];
  /** Fields that will be written. */
  fill: FillPlanEntry[];
  /** File inputs that will receive the CV. */
  uploads: FillPlanEntry[];
  /** Fields left empty, with the reason. */
  skipped: FillPlanEntry[];
  /** Field texts that could not be mapped to anything. */
  unknown: string[];
}

export interface PlanOptions {
  /** Values per field key. */
  values: FieldValues;
  /**
   * The CV file to attach to the form's resume input. Without it a file input
   * is left alone, because a file cannot be typed into.
   */
  resumePath?: string;
  /**
   * Answers to questions the field patterns do not know (JH-089). Only an
   * exact wording match is used; the rest stays empty.
   */
  bank?: readonly BankAnswer[];
  /** The company of the posting, so a company-scoped answer can match. */
  company?: string | null;
}

/**
 * Decides what to do with every field of a form.
 *
 * Rules:
 * - a submit control is never touched
 * - a sensitive field (password, card number, ...) is never touched
 * - a field without a value stays empty
 * - a field we cannot map is reported and left empty
 */
export function planFill(fields: FormField[], options: PlanOptions): FillPlan {
  const entries: FillPlanEntry[] = [];
  const unknown: string[] = [];

  for (const field of fields) {
    const text = field.text.trim();
    const isSubmit = field.type === "submit" || field.type === "button" || isSubmitControl(text);
    const isSensitive = isSensitiveField(text);

    if (isSubmit) {
      entries.push({ handle: field.handle, key: null, action: "skip-submit", text });
      continue;
    }
    if (isSensitive) {
      entries.push({ handle: field.handle, key: null, action: "skip-sensitive", text });
      continue;
    }
    if (field.isFile || field.type === "file") {
      const fileKey = matchFieldKey(text);
      if (options.resumePath !== undefined && fileKey === "resumeFile") {
        entries.push({
          handle: field.handle,
          key: fileKey,
          action: "upload",
          value: options.resumePath,
          text,
        });
        continue;
      }
      entries.push({ handle: field.handle, key: null, action: "skip-no-value", text });
      continue;
    }

    // The bank matches on the label alone: the rest of `text` is the input's
    // name and id, which would never equal a stored question.
    const bankHit = matchBankAnswer(field.label || text, options.bank ?? [], options.company);

    const key = matchFieldKey(text);
    if (!key) {
      if (bankHit) {
        entries.push({
          handle: field.handle,
          key: null,
          action: "fill",
          value: bankHit.answer,
          text,
          source: "bank",
          bankId: bankHit.id,
        });
        continue;
      }
      // Report the question, not the input's name: this list is what the
      // review page offers to save into the answer bank.
      unknown.push(field.label || text);
      entries.push({ handle: field.handle, key: null, action: "skip-unknown", text });
      continue;
    }

    const value = options.values[key];
    if (value === undefined || value === "") {
      // The structured answer is empty, but the user may have answered this
      // exact question by hand before.
      if (bankHit) {
        entries.push({
          handle: field.handle,
          key,
          action: "fill",
          value: bankHit.answer,
          text,
          source: "bank",
          bankId: bankHit.id,
        });
        continue;
      }
      entries.push({ handle: field.handle, key, action: "skip-no-value", text });
      continue;
    }

    entries.push({ handle: field.handle, key, action: "fill", value, text, source: "field" });
  }

  return {
    entries,
    fill: entries.filter((e) => e.action === "fill"),
    uploads: entries.filter((e) => e.action === "upload"),
    skipped: entries.filter((e) => e.action !== "fill" && e.action !== "upload"),
    unknown,
  };
}

/** A one-line summary of the plan, for the CLI output. */
export function summarizePlan(plan: FillPlan): string {
  const parts = [`${plan.fill.length} filled`];
  const fromBank = plan.fill.filter((entry) => entry.source === "bank").length;
  if (fromBank > 0) parts.push(`${fromBank} from the answer bank`);
  if (plan.uploads.length > 0) parts.push(`${plan.uploads.length} file(s) attached`);
  const noValue = plan.skipped.filter((e) => e.action === "skip-no-value").length;
  if (noValue > 0) parts.push(`${noValue} without an answer`);
  if (plan.unknown.length > 0) parts.push(`${plan.unknown.length} unknown`);
  const sensitive = plan.skipped.filter((e) => e.action === "skip-sensitive").length;
  if (sensitive > 0) parts.push(`${sensitive} sensitive (skipped)`);
  return parts.join(", ");
}
