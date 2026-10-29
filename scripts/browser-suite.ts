#!/usr/bin/env bun
/**
 * The browser packages, on a throwaway database.
 *
 * Two gates live in these packages: `packages/autofill` and
 * `packages/apply/src/prepare.browser.test.ts` need a real Chromium
 * (RUN_BROWSER_TESTS=1), while `packages/apply/src/bulk-apply.test.ts` needs a
 * database (RUN_DB_TESTS=1). Running the folder without either gate leaves
 * tests skipped, so this sets both: the scratch database comes from
 * scripts/scratch-db.ts, the same one `bun run test` uses.
 *
 * scripts/browser-tests.ts picks a Chromium and calls this, locally or inside
 * the compose `api` image. Running it by hand needs a Chromium that starts.
 */
import { describeError, runOnScratchDb } from "./scratch-db.ts";

/** The packages whose tests need a real browser. */
export const TEST_PATHS = ["packages/autofill", "packages/apply"] as const;

/** Runs the browser packages with both gates open. Returns the exit code. */
export async function runBrowserSuite(args: string[]): Promise<number> {
  return runOnScratchDb({
    label: "browser tests",
    paths: TEST_PATHS,
    env: { RUN_BROWSER_TESTS: "1" },
    extra: args.filter((arg) => arg !== "--keep"),
    keep: args.includes("--keep"),
  });
}

if (import.meta.main) {
  runBrowserSuite(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error("browser tests: " + describeError(error));
      process.exit(1);
    });
}
