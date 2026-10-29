/**
 * Guard for the two suite runners.
 *
 * Both scripts hand their paths to `bun test`, so the paths are the contract:
 * `bun run test` must cover the same files as `bun run test:unit` (only the
 * database differs), and the coverage gate must measure exactly what CI runs.
 */
import { describe, expect, it } from "bun:test";
import { COVERAGE_FLAGS, TEST_PATHS } from "./coverage.ts";
import { TEST_PATHS as FULL_SUITE_PATHS } from "./test.ts";

describe("the measured scope", () => {
  it("covers the same paths as bun run test", () => {
    expect([...TEST_PATHS]).toEqual([...FULL_SUITE_PATHS]);
  });

  it("writes an lcov report the gate can read", () => {
    expect([...COVERAGE_FLAGS]).toContain("--coverage-reporter=lcov");
    expect([...COVERAGE_FLAGS]).toContain("--coverage-dir=coverage");
  });
});

describe("bun run test", () => {
  it("runs the same paths as test:unit, so only the database differs", () => {
    expect([...FULL_SUITE_PATHS]).toEqual(["apps", "packages", "scripts"]);
  });

  it("leaves the Playwright specs alone", () => {
    // tests/e2e/specs/*.spec.ts fail under bun test; they belong to `bun run test:e2e`.
    expect([...FULL_SUITE_PATHS].some((path) => path.startsWith("tests"))).toBe(false);
  });
});
