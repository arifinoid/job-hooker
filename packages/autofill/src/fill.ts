/**
 * Browser driver for the ATS autofill.
 *
 * The flow is deliberately one-way: open the form, fill what we know, take a
 * screenshot, and stop. The submit button is never clicked — the user reviews
 * the form and presses submit themselves.
 */
import { launchChromium, type Browser, type Page } from "@jh/browser";
import {
  isDropdownInput,
  pickDropdownOption,
  type DropdownHandle,
} from "./dropdown.ts";
import { planFill, summarizePlan, type FillPlan, type FormField } from "./plan.ts";
import type { BankAnswer } from "./bank.ts";
import { assertAllowedUrl } from "./safety.ts";
import { findApplyControl } from "./apply-link.ts";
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
  /** Stored answers for questions the field patterns do not know (JH-089). */
  bank?: readonly BankAnswer[];
  /** The company of the posting, for company-scoped bank answers. */
  company?: string | null;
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
  /** Answer-bank entries that answered a field, for the usage counter. */
  bankUsed: string[];
  /** Texts of the fields that were left empty. */
  skipped: string[];
  /** Field texts that could not be mapped to anything. */
  unknown: string[];
  /** Required fields that are still empty after the fill. */
  requiredMissing: string[];
  /** Captcha, OTP or password fields on the page. */
  blockers: string[];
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
  /** The label alone, for the answer bank: `text` also carries name and id. */
  label: string;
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
  // The human wording of the field: the label if there is one, then the
  // aria-label, the placeholder and finally the name.
  const label = (info.labels || info.ariaLabel || info.placeholder || info.name || info.id).trim();

  return { type: info.type, text, label, isFile: info.isFile, isSubmit: false };
}

type ElementHandleLike = {
  evaluate: (fn: (el: Element) => unknown) => Promise<unknown>;
  fill: (value: string) => Promise<void>;
  selectOption: (value: string) => Promise<void>;
  setInputFiles: (path: string) => Promise<void>;
  isVisible: () => Promise<boolean>;
};

/**
 * Collects the fields and the element handles behind them in one pass.
 *
 * The handles must come from the same snapshot as the descriptions: an ATS page
 * re-renders while it is being read, and a second `page.$$()` returns a list
 * whose positions no longer match the plan (that is how a resume input became
 * "not a file input element").
 */
export async function collectFieldHandles(
  page: Page,
): Promise<{ fields: FormField[]; handles: ElementHandleLike[] }> {
  const handles = await page.$$("input, textarea, select");
  const fields: FormField[] = [];
  const elements: ElementHandleLike[] = [];

  for (let index = 0; index < handles.length; index++) {
    const handle = handles[index]!;
    const info = await describeElement(page, handle as never);
    fields.push({
      handle: String(index),
      text: info.text,
      label: info.label,
      type: info.type,
      isFile: info.isFile,
    });
    elements.push(handle as never as ElementHandleLike);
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

  return { fields, handles: elements };
}

/** Collects the fillable fields and the submit controls of the current page. */
export async function collectFields(page: Page): Promise<FormField[]> {
  return (await collectFieldHandles(page)).fields;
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

    // Some boards (Ashby) are SPAs that render their controls only after a
    // client-side fetch, so a snapshot taken at `domcontentloaded` can be empty
    // and miss the "Apply" control entirely. Wait until the page has produced
    // either a form field or an apply control before reasoning about it
    // (JH-098). The loop is bounded so a genuinely blank page still proceeds.
    let { fields, handles } = await collectFieldHandles(page);
    {
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline && fields.length === 0 && !(await findApplyControl(page))) {
        await page.waitForTimeout(1_000);
        const again = await collectFieldHandles(page);
        fields = again.fields;
        handles = again.handles;
      }
    }
    const plan = planFill(fields, {
      values: options.values,
      resumePath: options.resumePath,
      bank: options.bank,
      company: options.company,
    });

    const filled: string[] = [];
    const uploaded: string[] = [];
    // A field that was matched but could not be written: hidden duplicate,
    // read-only, gone after a re-render. It is reported, never retried.
    const unwritable: string[] = [];
    if (!options.dryRun) {
      // Greenhouse ships the same key twice (a visible input and a hidden one
      // inside a collapsed widget). Writing both made the whole run time out on
      // the hidden copy, so a key is written once, into its visible field.
      const writtenKeys = new Set<string>();

      for (const entry of plan.fill) {
        const element = handles[Number(entry.handle)] as never as ElementHandleLike | undefined;
        if (!element) continue;
        if (entry.key && writtenKeys.has(entry.key)) continue;
        if (!(await element.isVisible())) {
          unwritable.push(`${entry.text} (hidden)`);
          continue;
        }

        // A dropdown built out of a div (react-select, what Greenhouse uses)
        // only commits when an option is clicked, so it is picked instead of
        // typed into. A list that shows nothing is reported, never counted.
        if (await isDropdownInput(element as never as DropdownHandle)) {
          try {
            const picked = await pickDropdownOption(
              page,
              element as never as DropdownHandle,
              entry.value ?? "",
            );
            if (!picked.picked) {
              unwritable.push(`${entry.text} (${picked.reason ?? "not picked"})`);
              continue;
            }
            if (entry.key) writtenKeys.add(entry.key);
            filled.push(entry.text);
          } catch (err) {
            const message = err instanceof Error ? err.message.split("\n")[0] : String(err);
            unwritable.push(`${entry.text} (${message})`);
          }
          continue;
        }

        try {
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
          if (entry.key) writtenKeys.add(entry.key);
          filled.push(entry.text);
        } catch (err) {
          const message = err instanceof Error ? err.message.split("\n")[0] : String(err);
          unwritable.push(`${entry.text} (${message})`);
        }
      }

      for (const entry of plan.uploads) {
        const element = handles[Number(entry.handle)] as never as ElementHandleLike | undefined;
        if (!element || !entry.value) continue;
        // A file input is usually hidden behind a dropzone, so visibility is
        // not a reason to skip it: setInputFiles only needs it attached.
        try {
          await element.setInputFiles(entry.value);
          uploaded.push(entry.text);
        } catch (err) {
          const message = err instanceof Error ? err.message.split("\n")[0] : String(err);
          unwritable.push(`${entry.text} (${message})`);
        }
      }
    }

    // The form's own verdict, recorded with the fill: what is still required
    // and whether the page would refuse a submit anyway.
    const state = await inspectForm(page);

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
        bankUsed: plan.fill
          .filter((entry) => entry.source === "bank" && entry.bankId)
          .map((entry) => entry.bankId as string),
        skipped: [...plan.skipped.map((entry) => entry.text), ...unwritable],
        unknown: plan.unknown,
        requiredMissing: state.requiredMissing,
        blockers: state.blockers,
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

/** What the page says about itself: blockers, required gaps, text. */
export interface FormInspection {
  /** Captcha, OTP or a password field: nothing may be submitted past this. */
  blockers: string[];
  /** Required fields that are still empty, by label. */
  requiredMissing: string[];
  /** The form came back with validation errors. */
  invalid: boolean;
  /** Visible text of the page, trimmed. */
  text: string;
}

/**
 * Reads the state of the form in one round trip.
 *
 * Shared by the fill runner (which reports it) and the submit runner (which
 * refuses on it), so both agree on what "incomplete" means.
 */
export async function inspectForm(page: Page): Promise<FormInspection> {
  return (await page.evaluate(() => {
    const bodyText = (document.body?.innerText ?? "").replace(/\s+/g, " ").trim();

    const blockers: string[] = [];
    // Greenhouse embeds reCAPTCHA Enterprise in invisible mode: there is no
    // puzzle to solve, so it is not a blocker a human has to clear. Only a
    // captcha the applicant must actually interact with is.
    const captchaFrames = Array.from(
      document.querySelectorAll('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"]'),
    ).filter((frame) => !/size=invisible/i.test(frame.getAttribute("src") ?? ""));
    const captchaWidget = document.querySelector(
      '.g-recaptcha:not([data-size="invisible"]), .h-captcha:not([data-size="invisible"]), .cf-turnstile',
    );
    if (captchaFrames.length > 0 || captchaWidget) blockers.push("captcha");
    if (document.querySelector('input[type="password"]')) blockers.push("password");
    if (/verification code|one[- ]time code|\botp\b|verify you are human/i.test(bodyText)) {
      blockers.push("verification");
    }

    /**
     * The text that names a field, or null when nothing does.
     *
     * The widgets that hide their input behind a div (react-select, the one
     * Greenhouse uses for its dropdowns) put `required` on an aria-hidden
     * input and the name on the label of the wrapper, so both have to be read.
     */
    const nameOf = (el: Element): string | null => {
      const node = el as HTMLInputElement;
      const fromLabels = node.labels ? Array.from(node.labels).map((l) => l.textContent ?? "") : [];
      const fromAria = (node.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => document.getElementById(id)?.textContent ?? "");
      const widget = el.closest(".select__container") ?? el.closest(".select");
      const fromWidget = widget
        ? Array.from(widget.querySelectorAll("label")).map((l) => l.textContent ?? "")
        : [];
      const text = [...fromLabels, ...fromAria, ...fromWidget, node.getAttribute("aria-label") ?? ""]
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      return text || null;
    };

    /** An input a sighted user cannot reach: a duplicate the widget keeps. */
    const isDecorative = (el: Element): boolean =>
      el.getAttribute("aria-hidden") === "true" || (el as HTMLElement).tabIndex === -1;

    const requiredMissing = Array.from(
      document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
        "input, textarea, select",
      ),
    )
      .filter((el) => el.required && !el.disabled && el.type !== "hidden")
      .filter((el) =>
        el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")
          ? !el.checked
          : !el.value,
      )
      .map((el) => nameOf(el) ?? (isDecorative(el) ? null : el.tagName.toLowerCase()))
      .filter((text): text is string => text !== null);

    return {
      blockers,
      requiredMissing,
      invalid:
        document.querySelector('[aria-invalid="true"]') !== null ||
        /is required|please (fill|complete|enter)/i.test(bodyText),
      text: bodyText.slice(0, 600),
    };
  })) as FormInspection;
}

/** Fills an application form and stops at the review page. */
export async function fillApplicationForm(options: FillOptions): Promise<FillReport> {
  const opened = await openFilledForm(options);
  await opened.browser.close();
  return opened.report;
}
