/**
 * Safety rules for browser automation (JH-033).
 *
 * Hard rules, enforced by code and covered by tests:
 * 1. only the ATS domains in the allowlist may be opened
 * 2. a submit control is never clicked — except in `submit-form.ts`, which has
 *    its own, narrower allowlist (`SUBMIT_HOSTS`) and refuses without consent;
 *    the only other click in the project is an option of an open listbox, and
 *    it lives in `dropdown.ts`
 * 3. sensitive fields are never filled
 * 4. a screenshot of the review page is always taken
 */

/** The ATS domains the autofill may touch. */
export const ALLOWED_HOSTS = [
  "greenhouse.io",
  "lever.co",
  "ashbyhq.com",
] as const;

/**
 * The ATS domains the submit runner may press a button on.
 *
 * Narrower than the fill allowlist on purpose: a form can be filled on any ATS
 * we understand, but an application is only sent where the flow is known well
 * enough to tell a confirmation from a validation error.
 */
export const SUBMIT_HOSTS = ["greenhouse.io"] as const;

export class AutofillSafetyError extends Error {}

/** True when the URL belongs to one of the allowed ATS domains. */
export function isAllowedUrl(url: string, allowedHosts: readonly string[] = ALLOWED_HOSTS): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  const host = parsed.hostname.toLowerCase();
  return allowedHosts.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`),
  );
}

/** Throws when the URL is outside the allowlist. */
export function assertAllowedUrl(url: string, allowedHosts: readonly string[] = ALLOWED_HOSTS): void {
  if (!isAllowedUrl(url, allowedHosts)) {
    throw new AutofillSafetyError(
      `Refusing to open ${url}: only ${allowedHosts.join(", ")} are allowed.`,
    );
  }
}

/** The list of hosts the autofill is allowed to open, for reporting. */
export function allowedHostList(allowedHosts: readonly string[] = ALLOWED_HOSTS): string {
  return allowedHosts.join(", ");
}
