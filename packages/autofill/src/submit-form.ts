/**
 * The submit runner: the only place in the project that presses a button on an
 * ATS form.
 *
 * Everything else fills and stops (`fill.ts`). This file exists because
 * auto-submit was asked for, and it keeps the blast radius small:
 *
 *  - it refuses to run without `confirm: true` (the caller's explicit consent);
 *  - it only opens hosts in `SUBMIT_HOSTS`;
 *  - it refuses when the form still has an empty required field;
 *  - it refuses when it sees a captcha, an OTP or a password field, because
 *    solving those is not ours to do;
 *  - it clicks once and then waits for a confirmation. No retry: a second
 *    click on a half-submitted form is how people apply twice.
 */
import type { Page } from "@jh/browser";
import { openFilledForm, type FillOptions, type FillReport } from "./fill.ts";
import { assertAllowedUrl, AutofillSafetyError, SUBMIT_HOSTS } from "./safety.ts";

export type SubmitStatus = "submitted" | "unconfirmed" | "blocked" | "incomplete" | "failed";

export interface SubmitFormOptions extends FillOptions {
  /** Explicit consent. Without `true` nothing is clicked. */
  confirm: boolean;
  /** Where the confirmation screenshot is written. */
  confirmationScreenshotPath?: string;
  /** How long to wait for a confirmation page. */
  confirmationTimeoutMs?: number;
  /**
   * Overrides the submit allowlist. Only the tests use it: the default is
   * `SUBMIT_HOSTS`, and the safety test keeps it that way.
   */
  allowedHosts?: readonly string[];
}

export interface SubmitFormReport extends FillReport {
  status: SubmitStatus;
  /** True only when a confirmation was actually seen. */
  submitted: boolean;
  confirmationText: string | null;
  confirmationScreenshotPath: string | null;
  /** Required fields that were still empty when the button was about to be pressed. */
  requiredMissing: string[];
  /** Things that make an automatic submit unsafe (captcha, OTP, login). */
  blockers: string[];
  reason: string | null;
}

/** How long the confirmation page usually takes to appear. */
export const DEFAULT_CONFIRMATION_TIMEOUT_MS = 20_000;

/** The page state the runner needs: blockers, required fields, confirmation. */
interface PageProbe {
  blockers: string[];
  requiredMissing: string[];
  confirmed: boolean;
  invalid: boolean;
  text: string;
}

const CONFIRMATION_PATTERN =
  /(thank you|thanks for applying|application (has been|was) (received|submitted)|we (have|'ve) received your application|your application (has been|was) submitted)/i;

/** Reads the state of the page in one round trip. */
async function probe(page: Page): Promise<PageProbe> {
  return (await page.evaluate(() => {
    const bodyText = (document.body?.innerText ?? "").replace(/\s+/g, " ").trim();

    const blockers: string[] = [];
    if (document.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], .g-recaptcha, .h-captcha')) {
      blockers.push("captcha");
    }
    if (document.querySelector('input[type="password"]')) blockers.push("password");
    if (/verification code|one[- ]time code|\botp\b|verify you are human/i.test(bodyText)) {
      blockers.push("verification");
    }

    const label = (el: Element): string => {
      const node = el as HTMLInputElement;
      const labels = node.labels ? Array.from(node.labels).map((l) => l.textContent ?? "") : [];
      const text = [labels.join(" "), node.getAttribute("name") ?? "", node.getAttribute("id") ?? ""]
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      return text || node.tagName.toLowerCase();
    };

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
      .map(label);

    return {
      blockers,
      requiredMissing,
      confirmed: false,
      invalid:
        document.querySelector('[aria-invalid="true"]') !== null ||
        /is required|please (fill|complete|enter)/i.test(bodyText),
      text: bodyText.slice(0, 600),
    };
  })) as PageProbe;
}

/** Finds the button that sends the application, preferring a real submit control. */
async function findSubmitControl(page: Page) {
  const candidates = await page.$$(
    'button[type="submit"], input[type="submit"], form button, button',
  );
  let fallback: (typeof candidates)[number] | null = null;
  for (const candidate of candidates) {
    const info = (await candidate.evaluate((el) => {
      const node = el as HTMLButtonElement;
      return {
        type: (node.getAttribute("type") ?? "").toLowerCase(),
        text: (node.innerText || node.value || "").replace(/\s+/g, " ").trim(),
        visible: node.offsetParent !== null && !node.disabled,
      };
    })) as { type: string; text: string; visible: boolean };

    if (!info.visible) continue;
    if (info.type === "submit" || /submit|apply|send application/i.test(info.text)) {
      return candidate;
    }
    fallback ??= candidate;
  }
  return fallback;
}

/** Fills the form, presses submit once, and reports what happened. */
export async function submitApplicationForm(
  options: SubmitFormOptions,
): Promise<SubmitFormReport> {
  if (options.confirm !== true) {
    throw new AutofillSafetyError(
      "Refusing to submit: submitApplicationForm needs confirm: true.",
    );
  }
  const allowedHosts = options.allowedHosts ?? SUBMIT_HOSTS;
  assertAllowedUrl(options.url, allowedHosts);

  const opened = await openFilledForm({ ...options, allowedHosts });
  const { page, report } = opened;

  try {
    assertAllowedUrl(page.url(), allowedHosts);

    const before = await probe(page);
    const base: SubmitFormReport = {
      ...report,
      status: "blocked",
      submitted: false,
      confirmationText: null,
      confirmationScreenshotPath: null,
      requiredMissing: before.requiredMissing,
      blockers: before.blockers,
      reason: null,
    };

    if (before.blockers.length > 0) {
      return {
        ...base,
        reason: `The form needs ${before.blockers.join(", ")}; submit it by hand.`,
      };
    }
    if (before.requiredMissing.length > 0) {
      return {
        ...base,
        status: "incomplete",
        reason: `Required fields are still empty: ${before.requiredMissing.join(", ")}`,
      };
    }

    const control = await findSubmitControl(page);
    if (!control) {
      return { ...base, status: "failed", reason: "No submit control was found." };
    }

    await control.click();

    const timeout = options.confirmationTimeoutMs ?? DEFAULT_CONFIRMATION_TIMEOUT_MS;
    const deadline = Date.now() + timeout;
    let after = await probe(page);
    while (!after.confirmed && Date.now() < deadline) {
      const confirmed = CONFIRMATION_PATTERN.test(after.text);
      const movedOn = /confirmation|thank[-_]?you|applied/i.test(page.url());
      if (confirmed || movedOn) {
        after = { ...after, confirmed: true };
        break;
      }
      await page.waitForTimeout(500);
      after = await probe(page);
    }

    if (after.confirmed) {
      if (options.confirmationScreenshotPath) {
        await page.screenshot({ path: options.confirmationScreenshotPath, fullPage: true });
      }
      return {
        ...base,
        status: "submitted",
        submitted: true,
        confirmationText: after.text,
        confirmationScreenshotPath: options.confirmationScreenshotPath ?? null,
        reason: null,
      };
    }

    // No confirmation and the page complains: the form was rejected, not sent.
    if (after.invalid) {
      return {
        ...base,
        status: "incomplete",
        requiredMissing: after.requiredMissing,
        reason: "The form came back with validation errors; nothing was submitted.",
      };
    }

    return {
      ...base,
      status: "unconfirmed",
      reason: `No confirmation appeared within ${timeout} ms. Check the posting before applying again.`,
    };
  } finally {
    await opened.browser.close();
  }
}
