/**
 * App-level browser smoke test.
 *
 * The existing `smoke:browser` (packages/browser/src/smoke.ts) proves that
 * Chromium starts and can render a synthetic page. This one goes further: it
 * loads the real web app of the running stack, walks every page and reports
 * the console errors, the page errors and the failed requests. It is the
 * check that a deployment is actually usable, not just that the processes
 * are up.
 *
 * It is read-only: it visits the pages and never writes to the API.
 *
 * Usage (inside the container, where Chromium lives):
 *   docker compose exec api bun run scripts/smoke-web.ts
 *
 * Environment:
 *   SMOKE_BASE_URL   where the web app lives (default: http://web)
 *   SMOKE_SHOT_DIR   where the screenshots are written (default: /tmp/smoke)
 *
 * Exit code 0 = every page loaded, 1 = something failed.
 */
import { mkdirSync } from "node:fs";
import { launchChromium } from "../packages/browser/src/index.ts";

interface PageSpec {
  path: string;
  name: string;
  /** Whether a screenshot is written. */
  shot: boolean;
}

const PAGES: PageSpec[] = [
  { path: "/", name: "dashboard", shot: true },
  { path: "/jobs", name: "jobs", shot: true },
  { path: "/apply-run", name: "apply-run", shot: true },
  { path: "/applications", name: "applications", shot: false },
  { path: "/insights", name: "insights", shot: true },
  { path: "/settings", name: "settings", shot: true },
  { path: "/privacy", name: "privacy", shot: true },
  { path: "/cv", name: "cv", shot: false },
];

const BASE = (process.env.SMOKE_BASE_URL ?? "http://web").replace(/\/$/, "");
const OUT = process.env.SMOKE_SHOT_DIR ?? "/tmp/smoke";
mkdirSync(OUT, { recursive: true });

interface PageResult {
  status: number;
  rendered: boolean;
  apiCalls: number;
  errors: string[];
  failed: string[];
}

async function visit(browser: Awaited<ReturnType<typeof launchChromium>>["browser"], page: PageSpec): Promise<PageResult> {
  const errors: string[] = [];
  const failed: string[] = [];
  let apiCalls = 0;
  let status = 0;
  let rendered = false;

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  // The onboarding tour starts on its own for a browser that never saw it.
  // The smoke checks the app, not the tour, so the tour is marked as done.
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem("jh-tour-status", "completed");
    } catch {
      // Storage is blocked: the tour would start, which is not a failure.
    }
  });
  const tab = await context.newPage();

  tab.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text().slice(0, 200)}`);
  });
  tab.on("pageerror", (error) => errors.push(`pageerror: ${error.message.slice(0, 200)}`));
  tab.on("response", (response) => {
    const url = response.url();
    if (url.includes("/api/")) apiCalls++;
    // Every failed resource counts: a missing favicon is a broken page too.
    if (response.status() >= 400) failed.push(`${response.status()} ${url.replace(BASE, "")}`);
  });

  try {
    const response = await tab.goto(BASE + page.path, { waitUntil: "networkidle", timeout: 20_000 });
    status = response?.status() ?? 0;
    // The React root has children once the app has mounted.
    rendered = (await tab.locator("#root > *").count()) > 0;
  } catch (error) {
    errors.push(`goto: ${(error as Error).message.slice(0, 160)}`);
  }

  if (page.shot) {
    await tab.screenshot({ path: `${OUT}/${page.name}.png` }).catch(() => {});
  }

  await context.close();
  return { status, rendered, apiCalls, errors, failed };
}

/**
 * The onboarding tour (JH-045).
 *
 * The tour is the first thing a new user sees, so it has to work on a real
 * deployment: the card shows up, Next moves to the next step, and the tour
 * ends on the last one.
 */
async function checkTour(browser: Awaited<ReturnType<typeof launchChromium>>["browser"]): Promise<string[]> {
  const problems: string[] = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const tab = await context.newPage();
  tab.on("pageerror", (error) => problems.push(`pageerror: ${error.message.slice(0, 160)}`));

  try {
    await tab.goto(`${BASE}/dashboard?tour=1`, { waitUntil: "networkidle", timeout: 20_000 });
    await tab.waitForTimeout(1500);

    const card = tab.locator('[role="dialog"]');
    if ((await card.count()) === 0) {
      problems.push("the tour did not start");
    } else {
      const first = (await card.locator("h2").first().textContent())?.trim() ?? "";
      await card.getByRole("button", { name: "Next" }).click();
      await tab.waitForTimeout(1500);
      const second = (await card.locator("h2").first().textContent())?.trim() ?? "";
      if (first === second) problems.push(`Next did not move the tour (${first})`);
      if (!tab.url().includes("/jobs")) problems.push(`the tour did not walk to the jobs page (${tab.url()})`);
    }

    await tab.screenshot({ path: `${OUT}/tour.png` }).catch(() => {});
  } catch (error) {
    problems.push(`tour: ${(error as Error).message.slice(0, 160)}`);
  }

  await context.close();
  return problems;
}

async function main(): Promise<void> {
  const { browser, source } = await launchChromium({ headless: true });
  console.log(`chromium: ${source} — base: ${BASE}`);

  let failed = 0;
  for (const page of PAGES) {
    const result = await visit(browser, page);
    const bad = result.status !== 200 || !result.rendered || result.errors.length > 0 || result.failed.length > 0;
    if (bad) failed++;
    console.log(
      `${bad ? "FAIL" : "ok  "} ${page.path.padEnd(14)} http=${result.status} ` +
        `rendered=${result.rendered} api=${result.apiCalls} ` +
        `errors=${result.errors.length} failed=${result.failed.length}`,
    );
    for (const error of result.errors) console.log(`       ${error}`);
    for (const failure of result.failed) console.log(`       failed: ${failure}`);
  }

  const tourProblems = await checkTour(browser);
  if (tourProblems.length > 0) failed++;
  console.log(`${tourProblems.length === 0 ? "ok  " : "FAIL"} tour           ${tourProblems.length === 0 ? "started, next, walked to /jobs" : ""}`);
  for (const problem of tourProblems) console.log(`       ${problem}`);

  await browser.close();
  console.log(failed === 0 ? "ALL PAGES OK" : `${failed} PAGE(S) FAILED`);
  console.log(`screenshots: ${OUT}`);
  process.exit(failed === 0 ? 0 : 1);
}

await main();
