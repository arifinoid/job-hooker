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
import { inspectForm, openFilledForm, type FillOptions, type FillReport } from "./fill.ts";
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

const CONFIRMATION_PATTERN =
  /(thank you|thanks for applying|application (has been|was) (received|submitted)|we (have|'ve) received your application|your application (has been|was) submitted)/i;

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

    const before = await inspectForm(page);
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
    const isConfirmed = (state: { text: string }): boolean =>
      CONFIRMATION_PATTERN.test(state.text) ||
      /confirmation|thank[-_]?you|applied/i.test(page.url());

    let after = await inspectForm(page);
    let confirmed = isConfirmed(after);
    while (!confirmed && Date.now() < deadline) {
      await page.waitForTimeout(500);
      after = await inspectForm(page);
      confirmed = isConfirmed(after);
    }

    if (confirmed) {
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
