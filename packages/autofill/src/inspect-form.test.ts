import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { launchChromium, type Browser } from "@jh/browser";
import { inspectForm } from "./fill.ts";

// A real Chromium is needed: this runs in the CI job that installs one
// (RUN_BROWSER_TESTS=1) and is skipped everywhere else.
const browserDescribe = process.env.RUN_BROWSER_TESTS === "1" ? describe : describe.skip;

const FIXTURES = join(import.meta.dir, "fixtures");

browserDescribe("reading a form's own verdict", () => {
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let origin: string;

  beforeAll(async () => {
    const html = readFileSync(join(FIXTURES, "greenhouse-widgets.html"), "utf8");
    server = Bun.serve({
      port: 0,
      fetch: () => new Response(html, { headers: { "content-type": "text/html" } }),
    });
    origin = `http://127.0.0.1:${server.port}`;
    const launched = await launchChromium();
    if (!launched) throw new Error("no Chromium available");
    browser = launched.browser;
  });

  afterAll(async () => {
    await browser?.close();
    server?.stop(true);
  });

  it("names a required dropdown instead of reporting a bare tag", async () => {
    const page = await browser.newPage();
    await page.goto(`${origin}/apply`, { waitUntil: "domcontentloaded" });
    const state = await inspectForm(page);
    await page.close();

    expect(state.requiredMissing).toEqual(["Country*"]);
  }, 60_000);

  it("does not treat an invisible captcha as a blocker", async () => {
    const page = await browser.newPage();
    await page.goto(`${origin}/apply`, { waitUntil: "domcontentloaded" });
    const state = await inspectForm(page);
    await page.close();

    expect(state.blockers).toEqual([]);
  }, 60_000);
});
