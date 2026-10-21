/**
 * Browser smoke test (JH-030).
 *
 * Proves that a real browser can start, render a page, fill a form, and take
 * a screenshot. This is the gate for the autofill work (JH-031), which needs a
 * browser that can be driven.
 *
 * Usage:
 *   bun run smoke:browser
 *   bun run smoke:browser --screenshot ./var/artifacts/smoke.png
 *
 * Exit code 0 = the browser works, 1 = the browser is missing or broken.
 * On a host without the browser libraries this script fails on purpose: run it
 * inside the Docker image (`docker compose exec api bun run smoke:browser`).
 */
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { Browser } from "playwright-core";
import { launchChromium, resolveChromiumExecutable } from "./index.ts";

interface Options {
  screenshot: string;
  allowMissing: boolean;
}

function parseArgs(argv: string[]): Options {
  const options: Options = { screenshot: "", allowMissing: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--screenshot") {
      options.screenshot = argv[++i] ?? "";
    } else if (arg.startsWith("--screenshot=")) {
      options.screenshot = arg.slice("--screenshot=".length);
    } else if (arg === "--allow-missing") {
      options.allowMissing = true;
    }
  }
  return options;
}

const PAGE_HTML = `<!DOCTYPE html>
<html>
  <head><title>Job Hooker smoke test</title></head>
  <body>
    <h1 id="heading">Browser smoke test</h1>
    <label for="name">Name</label>
    <input id="name" type="text" />
    <button id="submit" onclick="document.getElementById('output').textContent = document.getElementById('name').value">
      Submit
    </button>
    <p id="output"></p>
  </body>
</html>`;

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));

  const resolved = resolveChromiumExecutable();
  if (!resolved) {
    const message =
      "Chromium is not available on this machine.\n" +
      "  - Inside Docker: docker compose exec api bun run scripts/smoke-test-browser.ts\n" +
      "  - On the host: set CHROME_PATH, or install the Playwright browsers.\n" +
      "  - A host without the browser system libraries (libglib) cannot run Chromium; use Docker.";
    if (options.allowMissing) {
      console.log(`SKIP: ${message}`);
      return;
    }
    console.error(message);
    process.exit(1);
  }

  console.log(`Chromium: ${resolved.path} (source: ${resolved.source})`);

  let browser: Browser;
  try {
    ({ browser } = await launchChromium());
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const missingLibs = /error while loading shared libraries: ([^\s]+)/.exec(message);
    if (missingLibs) {
      console.error(
        `FAIL: Chromium could not start because the system library ${missingLibs[1]} is missing.\n` +
          "  This host cannot run Chromium; run the smoke test inside Docker:\n" +
          "    docker compose exec api bun run smoke:browser",
      );
      process.exit(1);
    }
    throw err;
  }

  try {
    const page = await browser.newPage();
    await page.setContent(PAGE_HTML, { waitUntil: "load" });

    const heading = await page.textContent("#heading");
    if (heading?.trim() !== "Browser smoke test") {
      throw new Error(`unexpected heading: ${heading}`);
    }

    await page.fill("#name", "Job Hooker");
    await page.click("#submit");
    const output = (await page.textContent("#output"))?.trim();
    if (output !== "Job Hooker") {
      throw new Error(`form interaction failed, output was: ${output}`);
    }

    const title = await page.title();
    if (title !== "Job Hooker smoke test") {
      throw new Error(`unexpected title: ${title}`);
    }

    if (options.screenshot) {
      await mkdir(dirname(options.screenshot), { recursive: true });
      await page.screenshot({ path: options.screenshot, fullPage: true });
      console.log(`Screenshot: ${options.screenshot}`);
    }

    console.log("PASS: the browser started, rendered the page, and handled form input.");
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(`FAIL: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
