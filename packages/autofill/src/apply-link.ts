/**
 * Follow the outbound "Apply" control of a page that is not an ATS.
 *
 * Why this exists (JH-093): most postings in the database link to an aggregator
 * page (indeed.com/rc/clk, jobicy.com/jobs/<id>, a company careers page), and
 * the real form sits one hop behind it. An HTTP-only resolver cannot find it —
 * verified 2026-11-03: jobicy's outbound links go to the employer's site,
 * himalayas.app and indeed.com answer 403, and Stripe builds the greenhouse
 * form with JavaScript after the click. So the hop happens in the browser.
 *
 * The rules this module must keep:
 *  - it clicks at most ONE control, and only one whose whole text is an apply
 *    verb ("Apply", "Apply now", "Bewerben", "Lamar", ...);
 *  - it never fills, never types, never submits;
 *  - it returns a URL only when that URL is on the allowlist, so the caller can
 *    never be handed a host the autofill is not allowed to open.
 *
 * `packages/apply/src/safety.test.ts` keeps the first rule honest: this is one
 * of three files allowed to click, and it may only click an apply control.
 */
import { launchChromium, type Page } from "@jh/browser";
import { isAllowedUrl } from "./safety.ts";

/**
 * The whole visible text of the control. Anchored on purpose: "Apply with
 * LinkedIn" or "Apply filters" is not the application form.
 */
const APPLY_TEXT =
  /^(apply( now| for this job| to this job| here)?|bewerben|jetzt bewerben|lamar( sekarang)?|melamar)$/i;

/** How long to wait for the click to land somewhere. */
const DEFAULT_WAIT_MS = 6_000;

export interface ApplyLinkOptions {
  /** The page to open (a posting page, not an ATS form). */
  url: string;
  /** Hosts the result may point at. */
  allowedHosts: readonly string[];
  /** Milliseconds to wait after the click. */
  waitMs?: number;
  /** Extra Chromium flags. */
  args?: string[];
}

export interface ApplyLinkResult {
  /** The allowlisted URL the control led to, or null. */
  url: string | null;
  /** The visible text of the control that was clicked. */
  control: string | null;
  /** Why no destination was found, for the report. */
  reason: string | null;
}

function normalise(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** The first visible anchor or button whose whole text is an apply verb. */
export async function findApplyControl(page: Page): Promise<{ handle: ReturnType<Page["locator"]>; text: string } | null> {
  // Prefer <button> over <a>: on some boards (Ashby) the anchor with the same
  // "Apply" text is a tab trigger that only switches views, while the button
  // actually reveals the application form. Clicking the anchor first left the
  // filler staring at a description page with zero fields (JH-098).
  const groups = [page.locator("button"), page.locator("a")];
  for (const group of groups) {
    const total = Math.min(await group.count(), 300);
    for (let index = 0; index < total; index++) {
      const handle = group.nth(index);
      if (!(await handle.isVisible().catch(() => false))) continue;
      const text = normalise(await handle.innerText().catch(() => ""));
      if (APPLY_TEXT.test(text)) return { handle, text };
    }
  }
  return null;
}

/**
 * True for an Ashby posting page that still needs the "Apply" click to reveal
 * the form. Ashby's /application URLs are already the form and are
 * short-circuited like any other allowlisted page.
 */
function isAshbyPostingNeedingHop(url: string): boolean {
  try {
    const parsed = new URL(url);
    return /ashbyhq\.com$/i.test(parsed.hostname) && !/\/application($|\/)/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

/** True when two URLs point at the same document (the hash does not count). */
function samePage(a: string, b: string): boolean {
  try {
    const left = new URL(a);
    const right = new URL(b);
    return (
      left.origin === right.origin &&
      left.pathname === right.pathname &&
      left.search === right.search
    );
  } catch {
    return a === b;
  }
}

/**
 * Every URL the browser could have landed on after the click, minus the page we
 * started from: staying on the posting is not a hop.
 *
 * Tabs come first, then the page itself, then iframes — an ad window must not
 * hide the tab that actually holds the form.
 */
function observedUrls(page: Page, popupUrls: string[], startUrl: string): string[] {
  const urls = new Set<string>();
  for (const url of popupUrls) urls.add(url);
  urls.add(page.url());
  // A modal often holds the form in an iframe (greenhouse embed, ...).
  for (const frame of page.frames()) urls.add(frame.url());
  return [...urls].filter((url) => url.startsWith("http") && !samePage(url, startUrl));
}

/**
 * Opens `url`, clicks the apply control once, and returns the allowlisted URL
 * the browser ended up on.
 */
export async function followApplyLink(options: ApplyLinkOptions): Promise<ApplyLinkResult> {
  // An already-allowlisted URL is the application form itself (e.g. a Greenhouse
  // job-board page): return it without opening a browser. The one exception is
  // an Ashby posting page, which serves the job description at the posting URL
  // and only reveals the application form after the "Apply" control is clicked
  // on the same page. Short-circuiting it would hand the filler a description
  // page with zero fields (JH-098), so Ashby postings fall through to the
  // click path below.
  if (isAllowedUrl(options.url, options.allowedHosts) && !isAshbyPostingNeedingHop(options.url)) {
    return { url: options.url, control: null, reason: null };
  }

  const { browser } = await launchChromium({ args: options.args });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(options.url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForTimeout(2_000);

    const found = await findApplyControl(page);
    if (!found) {
      return {
        url: null,
        control: null,
        reason: "No apply control on the page (looked for an anchor or button that says Apply).",
      };
    }

    // Collect every window the click opens before clicking: ad networks often
    // open their own tab, so the first popup is not necessarily the form.
    const popups: Page[] = [];
    page.on("popup", (popup) => popups.push(popup));
    // noWaitAfter: the click may trigger a client-side route change (Ashby), so
    // waiting for the action to settle would throw and abort before polling.
    await found.handle.click({ timeout: 10_000, noWaitAfter: true }).catch(() => {});

    // Poll instead of sleeping a fixed time: a form that loads in a modal is
    // there after ~1s, a slow one after several, and waiting the whole budget
    // when it already appeared would make every prepare slower.
    const deadline = Date.now() + (options.waitMs ?? DEFAULT_WAIT_MS);
    let urls: string[] = [];
    let allowed: string | undefined;
    do {
      urls = observedUrls(page, popups.map((popup) => popup.url()), options.url);
      allowed = urls.find((url) => isAllowedUrl(url, options.allowedHosts));
      if (allowed) break;
      await page.waitForTimeout(250);
    } while (Date.now() < deadline);

    if (allowed) return { url: allowed, control: found.text, reason: null };

    // The click revealed an inline form on the same page (Ashby does this: the
    // posting URL is allowlisted and the form appears after the click). Return
    // the current page so the filler can fill it in place.
    if (isAllowedUrl(options.url, options.allowedHosts)) {
      return { url: options.url, control: found.text, reason: null };
    }

    // Only tabs and the page itself are worth reporting: ad iframes would bury
    // the real answer.
    const landed = [...popups.map((popup) => popup.url()), page.url()].filter(
      (url) => url.startsWith("http") && !samePage(url, options.url),
    );
    const hosts = [...new Set(landed.map((url) => new URL(url).hostname))];
    return {
      url: null,
      control: found.text,
      reason: hosts.length
        ? `"${found.text}" led to ${hosts.join(", ")}, which is not an ATS we can fill.`
        : `"${found.text}" did not open another page.`,
    };
  } finally {
    await browser.close().catch(() => {});
  }
}
