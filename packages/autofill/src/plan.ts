/**
 * The autofill plan: what to write into which form field.
 *
 * This is a pure function so it can be tested against HTML fixtures without a
 * browser (FR-APPLY: "ada test dengan HTML fixture form").
 */
import { isSensitiveField, isSubmitControl, matchFieldKey, type FieldKey } from "./fields.ts";
import type { FieldValues } from "./values.ts";

export interface FormField {
  /** A stable handle for the field (name, id, or a generated one). */
  handle: string;
  /** The text used for matching: label + name + placeholder. */
  text: string;
  type: string;
  /** File inputs need a file, not a value. */
  isFile?: boolean;
}

export type FillAction = "fill" | "skip-no-value" | "skip-unknown" | "skip-sensitive" | "skip-submit";

export interface FillPlanEntry {
  handle: string;
  key: FieldKey | null;
  action: FillAction;
  value?: string;
  /** The original text of the field, for the report. */
  text: string;
}

export interface FillPlan {
  entries: FillPlanEntry[];
  /** Fields that will be written. */
  fill: FillPlanEntry[];
  /** Fields left empty, with the reason. */
  skipped: FillPlanEntry[];
  /** Field texts that could not be mapped to anything. */
  unknown: string[];
}

export interface PlanOptions {
  /** Values per field key. */
  values: FieldValues;
  /** Skip file inputs (a resume is attached by hand). */
  skipFiles?: boolean;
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
      if (options.skipFiles !== false) {
        entries.push({ handle: field.handle, key: null, action: "skip-no-value", text });
        continue;
      }
    }

    const key = matchFieldKey(text);
    if (!key) {
      unknown.push(text);
      entries.push({ handle: field.handle, key: null, action: "skip-unknown", text });
      continue;
    }

    const value = options.values[key];
    if (value === undefined || value === "") {
      entries.push({ handle: field.handle, key, action: "skip-no-value", text });
      continue;
    }

    entries.push({ handle: field.handle, key, action: "fill", value, text });
  }

  return {
    entries,
    fill: entries.filter((e) => e.action === "fill"),
    skipped: entries.filter((e) => e.action !== "fill"),
    unknown,
  };
}

/** A one-line summary of the plan, for the CLI output. */
export function summarizePlan(plan: FillPlan): string {
  const parts = [`${plan.fill.length} filled`];
  const noValue = plan.skipped.filter((e) => e.action === "skip-no-value").length;
  if (noValue > 0) parts.push(`${noValue} without an answer`);
  if (plan.unknown.length > 0) parts.push(`${plan.unknown.length} unknown`);
  const sensitive = plan.skipped.filter((e) => e.action === "skip-sensitive").length;
  if (sensitive > 0) parts.push(`${sensitive} sensitive (skipped)`);
  return parts.join(", ");
}
