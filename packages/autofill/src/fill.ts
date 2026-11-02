/**
 * Browser driver for the ATS autofill.
 *
 * The flow is deliberately one-way: open the form, fill what we know, take a
 * screenshot, and stop. The submit button is never clicked — the user reviews
 * the form and presses submit themselves.
 */
import { launchChromium, type Browser, type Page } from "@jh/browser";
import { planFill, summarizePlan, type FillPlan, type FormField } from "./plan.ts";
import { assertAllowedUrl } from "./safety.ts";
import type { FieldValues } from "./values.ts";

export interface FillOptions {
  /** The application form URL. */
  url: string;
  /** Values per field key. */
  values: FieldValues;
  /** Where to store the review screenshot. */
  screenshotPath: string;
  /** Hosts that may be opened. */
  allowedHosts?: readonly string[];
  /** The CV file to attach to the resume input. */
  resumePath?: string;
  /** Do not write anything, only report what would happen. */
  dryRun?: boolean;
  /** Extra Chromium flags. */
  args?: string[];
}

export interface FillReport {
  url: string;
  plan: FillPlan;
  summary: string;
  screenshotPath?: string;
  /** Texts of the fields that were written. */
  filled: string[];
  /** Texts of the file inputs that received the CV. */
  uploaded: string[];
  /** Texts of the fields that were left empty. */
  skipped: string[];
  /** Field texts that could not be mapped to anything. */
  unknown: string[];
  /** The submit controls that were deliberately left alone. */
  submitControls: string[];
  /** Always true: the autofill stops at the review page. */
  stoppedAtReview: true;
}

const TEXT_INPUT_TYPES = new Set([
  "text",
  "email",
  "tel",
  "url",
  "number",
  "search",
  "date",
  "month",
  "week",
  "time",
  "datetime-local",
]);

interface FieldInfo {
  type: string;
  text: string;
  isFile: boolean;
  isSubmit: boolean;
}

async function describeElement(page: Page, element: ElementHandleLike): Promise<FieldInfo> {
  const info = (await element.evaluate((el) => {
    const node = el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLButtonElement;
    const labels = node.labels ? Array.from(node.labels).map((l) => l.textContent ?? "") : [];
    // An <input> without a type attribute is a text input, and a <textarea>
    // is a text input too. Reporting the tag name made both unfillable.
    const tag = node.tagName.toLowerCase();
    const declared = node.getAttribute("type")?.toLowerCase();
    return {
      type: declared ?? (tag === "input" ? "text" : tag),
      name: node.getAttribute("name") ?? "",
      id: node.getAttribute("id") ?? "",
      placeholder: node.getAttribute("placeholder") ?? "",
      ariaLabel: node.getAttribute("aria-label") ?? "",
      labels: labels.join(" "),
      isFile: node instanceof HTMLInputElement && node.type === "file",
    };
  })) as {
    type: string;
    name: string;
    id: string;
    placeholder: string;
    ariaLabel: string;
    labels: string;
    isFile: boolean;
  };

  // The same string often appears as both name and id: keep it once. Dedupe on
  // whole strings, not on words: a word may legitimately repeat inside a label.
  const parts = [info.name, info.id, info.placeholder, info.ariaLabel, info.labels].filter(
    (part): part is string => Boolean(part),
  );
  const text = parts.filter((part, index) => parts.indexOf(part) === index).join(" ");

  return { type: info.type, text, isFile: info.isFile, isSubmit: false };
}

type ElementHandleLike = {
  evaluate: (fn: (el: Element) => unknown) => Promise<unknown>;
  fill: (value: string) => Promise<void>;
  selectOption: (value: string) => Promise<void>;
  setInputFiles: (path: string) => Promise<void>;
};

/** Collects the fillable fields and the submit controls of the current page. */
export async function collectFields(page: Page): Promise<FormField[]> {
  const handles = await page.$$("input, textarea, select");
  const fields: FormField[] = [];

  for (let index = 0; index < handles.length; index++) {
    const info = await describeElement(page, handles[index] as never);
    fields.push({
      handle: String(index),
      text: info.text,
      type: info.type,
      isFile: info.isFile,
    });
  }

  // Submit controls are collected for the report only; they are never filled.
  const buttons = await page.$$("button, input[type=submit], input[type=button]");
  for (let index = 0; index < buttons.length; index++) {
    const info = await describeElement(page, buttons[index] as never);
    fields.push({
      handle: `button-${index}`,
      text: info.text,
      type: "submit",
    });
  }

  return fields;
}

/** A filled form whose browser is still open. */
export interface OpenedForm {
  browser: Browser;
  page: Page;
  report: FillReport;
}

/**
 * Opens the form, writes what it knows and takes the review screenshot, but
 * leaves the browser open.
 *
 * Callers that only want a filled form close it right away
 * (`fillApplicationForm`). The submit runner keeps it open because pressing the
 * button is its job — and that runner is the only place allowed to click.
 */
export async function openFilledForm(options: FillOptions): Promise<OpenedForm> {
  assertAllowedUrl(options.url, options.allowedHosts);

  const { browser } = await launchChromium({ args: options.args });
  const page = await browser.newPage();

  try {
    await page.goto(options.url, { waitUntil: "domcontentloaded" });

    // The page may have redirected somewhere else (login, consent): check again.
    const currentUrl = page.url();
    assertAllowedUrl(currentUrl, options.allowedHosts);

    const fields = await collectFields(page);
    const plan = planFill(fields, {
      values: options.values,
      resumePath: options.resumePath,
    });

    const filled: string[] = [];
    const uploaded: string[] = [];
    if (!options.dryRun) {
      const handles = await page.$$("input, textarea, select");
      for (const entry of plan.fill) {
        const element = handles[Number(entry.handle)] as never as ElementHandleLike | undefined;
        if (!element) continue;

        const type = (await element.evaluate((el) => {
          const tag = el.tagName.toLowerCase();
          return (el as HTMLInputElement).getAttribute("type")?.toLowerCase() ?? (tag === "input" ? "text" : tag);
        })) as string;

        if (type === "select") {
          const options_ = (await element.evaluate((el) =>
            Array.from((el as HTMLSelectElement).options).map((option) => option.value),
          )) as string[];
          const wanted = (entry.value ?? "").toLowerCase();
          const match =
            options_.find((option) => option.toLowerCase() === wanted) ??
            options_.find((option) => option.toLowerCase().includes(wanted)) ??
            options_.find((option) => wanted.includes(option.toLowerCase()));
          if (!match) continue;
          await element.selectOption(match);
        } else if (TEXT_INPUT_TYPES.has(type) || type === "textarea") {
          await element.fill(entry.value ?? "");
        } else {
          continue;
        }
        filled.push(entry.text);
      }

      for (const entry of plan.uploads) {
        const element = handles[Number(entry.handle)] as never as ElementHandleLike | undefined;
        if (!element || !entry.value) continue;
        await element.setInputFiles(entry.value);
        uploaded.push(entry.text);
      }
    }

    // Safety net: filling must never submit, so the marker must stay unset.
    const submitted = await page.evaluate(() => {
      const marker = (window as unknown as Record<string, unknown>).__jh_autofill_submitted;
      return marker === true;
    });
    if (submitted) {
      throw new Error("Safety violation: the form was submitted.");
    }

    if (options.screenshotPath) {
      await page.screenshot({ path: options.screenshotPath, fullPage: true });
    }

    return {
      browser,
      page,
      report: {
        url: currentUrl,
        plan,
        summary: summarizePlan(plan),
        screenshotPath: options.screenshotPath,
        filled,
        uploaded,
        skipped: plan.skipped.map((entry) => entry.text),
        unknown: plan.unknown,
        submitControls: plan.skipped
          .filter((entry) => entry.action === "skip-submit")
          .map((entry) => entry.text),
        stoppedAtReview: true,
      },
    };
  } catch (err) {
    await browser.close();
    throw err;
  }
}

/** Fills an application form and stops at the review page. */
export async function fillApplicationForm(options: FillOptions): Promise<FillReport> {
  const opened = await openFilledForm(options);
  await opened.browser.close();
  return opened.report;
}
