#!/usr/bin/env bun
/**
 * Coverage run with a throwaway database.
 *
 * "bun test" skips the 144 DB tests unless RUN_DB_TESTS=1 is set, which drops
 * local coverage from ~77% to ~59%. Pointing those tests at the dev database
 * is not an option either: retention.test.ts and privacy.test.ts delete rows
 * as part of their assertions.
 *
 * So this script creates "<database>_cov", migrates it, runs the whole suite
 * against it, and drops it again. The dev database is only used as the
 * maintenance connection for CREATE/DROP; it is never written to.
 *
 *   bun run coverage
 *
 * Pass --keep to leave the scratch database behind for a post-mortem; the
 * name is printed at the end.
 *
 * The browser tests stay skipped here: they need a Chromium with its system
 * libraries, which CI installs in its own job. The run says so when it ends.
 */
import { connectDb } from "@jh/db";

/** The paths the CI job measures. apps/cli stays out: its scorecard needs pilot data. */
export const TEST_PATHS = ["packages/", "scripts/", "apps/api/src"] as const;

export const COVERAGE_FLAGS = [
  "--coverage",
  "--coverage-reporter=lcov",
  "--coverage-dir=coverage",
] as const;

/** Postgres truncates identifiers at 63 bytes. */
const MAX_IDENTIFIER = 63;
const SUFFIX = "_cov";

/** Reads the database name out of a connection URL. */
export function databaseName(url: string): string {
  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  if (!name) {
    throw new Error("DATABASE_URL has no database name: " + url);
  }
  return name;
}

/** Same connection, different database. */
export function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = "/" + name;
  return parsed.toString();
}

/**
 * "jobhooker" -> "jobhooker_cov".
 *
 * Anything outside [a-z0-9_] becomes an underscore so the name can go into
 * CREATE DATABASE without quoting, and the result is capped at the identifier
 * limit.
 */
export function scratchName(database: string): string {
  const cleaned = database.toLowerCase().replace(/[^a-z0-9_]/g, "_");
  const room = MAX_IDENTIFIER - SUFFIX.length;
  const base = cleaned.slice(0, room) || "jobhooker";
  return base + SUFFIX;
}

/** The env the suite needs; CI sets the same three. */
export function testEnv(base: NodeJS.ProcessEnv, scratchUrl: string): NodeJS.ProcessEnv {
  return {
    ...base,
    DATABASE_URL: scratchUrl,
    RUN_DB_TESTS: "1",
    API_TOKEN: base.API_TOKEN ?? "test-token",
    CORS_ORIGINS: base.CORS_ORIGINS ?? "https://allowed.example",
  };
}

function run(args: string[], env: NodeJS.ProcessEnv): number {
  const result = Bun.spawnSync({
    cmd: [process.execPath, ...args],
    env,
    stdout: "inherit",
    stderr: "inherit",
    stdin: "inherit",
  });
  return result.exitCode ?? 1;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const baseUrl = process.env.DATABASE_URL;
  if (!baseUrl) {
    console.error(
      "coverage: DATABASE_URL is not set.\n" +
        "  start the stack: docker compose up -d db\n" +
        "  then:           bun run coverage",
    );
    process.exit(1);
  }

  const scratch = scratchName(databaseName(baseUrl));
  const scratchUrl = withDatabase(baseUrl, scratch);

  console.log("coverage: scratch database " + scratch);

  const admin = await connectDb({ url: baseUrl, max: 1 });
  try {
    // FORCE disconnects whatever a previous, interrupted run left behind.
    await admin.unsafe("DROP DATABASE IF EXISTS " + scratch + " WITH (FORCE)");
    await admin.unsafe("CREATE DATABASE " + scratch);
  } catch (error) {
    await admin.end({ timeout: 5 });
    console.error("coverage: could not create " + scratch + ": " + describeError(error));
    process.exit(1);
  }
  await admin.end({ timeout: 5 });

  let exitCode = 1;
  try {
    const migrated = run(["run", "migrate"], { ...process.env, DATABASE_URL: scratchUrl });
    if (migrated !== 0) {
      console.error("coverage: migration failed, not running the suite");
      exitCode = migrated;
    } else {
      const extra = args.filter((arg) => arg !== "--keep");
      exitCode = run(
        ["test", ...TEST_PATHS, ...COVERAGE_FLAGS, ...extra],
        testEnv(process.env, scratchUrl),
      );
      if (exitCode !== 0) {
        console.error("coverage: the suite exited with " + exitCode + "; the gate was not run");
      } else if (process.env.RUN_BROWSER_TESTS !== "1") {
        console.log(
          "coverage: browser tests skipped (no Chromium here).\n" +
            "  to include them: RUN_BROWSER_TESTS=1 CHROME_PATH=<chromium> bun run coverage",
        );
      }
    }
  } finally {
    if (args.includes("--keep")) {
      console.log("coverage: kept " + scratch + " (" + scratchUrl + ")");
    } else {
      const cleanup = await connectDb({ url: baseUrl, max: 1 });
      try {
        await cleanup.unsafe("DROP DATABASE IF EXISTS " + scratch + " WITH (FORCE)");
        console.log("coverage: dropped " + scratch);
      } finally {
        await cleanup.end({ timeout: 5 });
      }
    }
  }

  process.exit(exitCode);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error("coverage: " + describeError(error));
    process.exit(1);
  });
}
