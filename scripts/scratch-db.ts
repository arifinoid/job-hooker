#!/usr/bin/env bun
/**
 * A throwaway database for the test suite.
 *
 * "bun test" skips the 144 DB tests unless RUN_DB_TESTS=1 is set, and pointing
 * those tests at the dev database is not an option: retention.test.ts and
 * privacy.test.ts delete rows as part of their assertions. So the runner
 * creates "<database>_cov", migrates it, runs the suite against it, and drops
 * it again. The dev database is only used as the maintenance connection for
 * CREATE/DROP; it is never written to.
 *
 * Both scripts/test.ts and scripts/coverage.ts build on this.
 */
import { connectDb } from "@jh/db";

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
    // The whole suite is one client from one IP. The production limit (120
    // requests per minute) turned ordinary test traffic into 429s, which hid
    // the response a test was actually checking.
    RATE_LIMIT_MAX: base.RATE_LIMIT_MAX ?? "100000",
    // Preparing a form on an aggregator URL opens a browser to follow its
    // "Apply" control (JH-093). The API route tests do not need that hop, and a
    // launch attempt here slows the whole suite down enough to time out other
    // files' hooks. The hop has its own browser tests.
    APPLY_FOLLOW_HOP: base.APPLY_FOLLOW_HOP ?? "0",
  };
}

export interface ScratchRun {
  /** Prefix for every log line, e.g. "coverage". */
  label: string;
  /** Paths handed to `bun test`. */
  paths: readonly string[];
  /** Flags that go between the paths and the caller's extra args. */
  flags?: readonly string[];
  /** Args the caller passes on to `bun test`. */
  extra?: readonly string[];
  /** Extra env for the suite, e.g. RUN_BROWSER_TESTS=1. */
  env?: Record<string, string>;
  /** Leave the database behind instead of dropping it. */
  keep?: boolean;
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

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Create the scratch database, migrate it, run the suite, drop it again.
 *
 * Returns the suite's exit code. Throws when the database cannot be prepared,
 * because a suite that silently runs without the DB tests is exactly the
 * misleading signal this exists to remove.
 */
export async function runOnScratchDb(spec: ScratchRun): Promise<number> {
  const baseUrl = process.env.DATABASE_URL;
  if (!baseUrl) {
    throw new Error(
      "DATABASE_URL is not set.\n" +
        "  start the stack: docker compose up -d db\n" +
        "  then:           bun run " + spec.label,
    );
  }

  const scratch = scratchName(databaseName(baseUrl));
  const scratchUrl = withDatabase(baseUrl, scratch);

  console.log(spec.label + ": scratch database " + scratch);

  const admin = await connectDb({ url: baseUrl, max: 1 });
  try {
    // FORCE disconnects whatever a previous, interrupted run left behind.
    await admin.unsafe("DROP DATABASE IF EXISTS " + scratch + " WITH (FORCE)");
    await admin.unsafe("CREATE DATABASE " + scratch);
  } catch (error) {
    await admin.end({ timeout: 5 });
    throw new Error("could not create " + scratch + ": " + describeError(error));
  }
  await admin.end({ timeout: 5 });

  try {
    const migrated = run(["run", "migrate"], { ...process.env, DATABASE_URL: scratchUrl });
    if (migrated !== 0) {
      console.error(spec.label + ": migration failed, not running the suite");
      return migrated;
    }
    return run(
      ["test", ...spec.paths, ...(spec.flags ?? []), ...(spec.extra ?? [])],
      { ...testEnv(process.env, scratchUrl), ...(spec.env ?? {}) },
    );
  } finally {
    if (spec.keep) {
      console.log(spec.label + ": kept " + scratch + " (" + scratchUrl + ")");
    } else {
      const cleanup = await connectDb({ url: baseUrl, max: 1 });
      try {
        await cleanup.unsafe("DROP DATABASE IF EXISTS " + scratch + " WITH (FORCE)");
        console.log(spec.label + ": dropped " + scratch);
      } finally {
        await cleanup.end({ timeout: 5 });
      }
    }
  }
}
