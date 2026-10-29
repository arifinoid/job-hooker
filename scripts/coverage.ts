#!/usr/bin/env bun
/**
 * Coverage run with a throwaway database.
 *
 * Runs the same suite as scripts/test.ts, but with lcov output, so the numbers
 * include the 144 DB tests instead of the ~59% you get when they are skipped.
 *
 *   bun run coverage
 *
 * Pass --keep to leave the scratch database behind for a post-mortem; the name
 * is printed at the end. Anything else is handed to `bun test`.
 *
 * The browser tests stay skipped here: they need a Chromium with its system
 * libraries, which CI installs in its own job. The run says so when it ends.
 */
import { describeError, runOnScratchDb } from "./scratch-db.ts";

/** Same paths as `bun run test`, so the gate measures the whole suite. */
export const TEST_PATHS = ["apps", "packages", "scripts"] as const;

export const COVERAGE_FLAGS = [
  "--coverage",
  "--coverage-reporter=lcov",
  "--coverage-dir=coverage",
] as const;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const exitCode = await runOnScratchDb({
    label: "coverage",
    paths: TEST_PATHS,
    flags: COVERAGE_FLAGS,
    extra: args.filter((arg) => arg !== "--keep"),
    keep: args.includes("--keep"),
  });

  if (exitCode !== 0) {
    console.error("coverage: the suite exited with " + exitCode + "; the gate was not run");
  } else if (process.env.RUN_BROWSER_TESTS !== "1") {
    console.log(
      "coverage: browser tests skipped (no Chromium here).\n" +
        "  to run them: bun run test:browser",
    );
  }

  process.exit(exitCode);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error("coverage: " + describeError(error));
    process.exit(1);
  });
}
