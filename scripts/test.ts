#!/usr/bin/env bun
/**
 * The whole suite, on a throwaway database.
 *
 * `bun test` on its own skips the 144 DB tests unless RUN_DB_TESTS=1 is set.
 * Setting that against the dev database is not an option: retention.test.ts and
 * privacy.test.ts delete rows as part of their assertions. So this creates
 * "<database>_cov", migrates it, runs the suite against it, and drops it again.
 *
 *   bun run test
 *
 * Use `bun run test:unit` for the fast loop: same paths, no database, the DB
 * tests report as skipped.
 *
 * Pass --keep to leave the scratch database behind; anything else is handed to
 * `bun test`. The browser tests stay skipped here (they need a Chromium with
 * its system libraries) — `bun run test:browser` is their command.
 */
import { describeError, runOnScratchDb } from "./scratch-db.ts";

/** Same paths as `bun run test:unit`, so the two commands differ only by the DB. */
export const TEST_PATHS = ["apps", "packages", "scripts"] as const;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const exitCode = await runOnScratchDb({
    label: "test",
    paths: TEST_PATHS,
    extra: args.filter((arg) => arg !== "--keep"),
    keep: args.includes("--keep"),
  });

  if (exitCode === 0 && process.env.RUN_BROWSER_TESTS !== "1") {
    console.log(
      "test: browser tests skipped (no Chromium here).\n" +
        "  to run them: bun run test:browser",
    );
  }

  process.exit(exitCode);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error("test: " + describeError(error));
    process.exit(1);
  });
}
