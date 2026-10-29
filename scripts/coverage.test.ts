/**
 * Guard for the coverage runner.
 *
 * The runner creates and drops a database, so the parts worth testing are the
 * ones that decide *which* database: a bug in \`scratchName\` or
 * \`withDatabase\` could point the deleting tests at the dev database.
 */
import { describe, expect, it } from "bun:test";
import {
  COVERAGE_FLAGS,
  TEST_PATHS,
  databaseName,
  scratchName,
  testEnv,
  withDatabase,
} from "./coverage.ts";

const URL_WITH_PASSWORD = "postgres://postgres:pass@127.0.0.1:5433/jobhooker";

describe("databaseName", () => {
  it("reads the database out of the url", () => {
    expect(databaseName(URL_WITH_PASSWORD)).toBe("jobhooker");
  });

  it("decodes an escaped name", () => {
    expect(databaseName("postgres://u@h:5432/job%20hooker")).toBe("job hooker");
  });

  it("refuses a url with no database", () => {
    expect(() => databaseName("postgres://u@h:5432")).toThrow();
  });
});

describe("withDatabase", () => {
  it("keeps everything but the database", () => {
    const next = withDatabase(URL_WITH_PASSWORD, "jobhooker_cov");
    expect(next).toBe("postgres://postgres:pass@127.0.0.1:5433/jobhooker_cov");
  });

  it("keeps query params", () => {
    const next = withDatabase("postgres://u@h:5432/a?sslmode=disable", "b");
    expect(next).toContain("sslmode=disable");
    expect(databaseName(next)).toBe("b");
  });
});

describe("scratchName", () => {
  it("appends the suffix", () => {
    expect(scratchName("jobhooker")).toBe("jobhooker_cov");
  });

  it("makes the name safe to put in CREATE DATABASE unquoted", () => {
    expect(scratchName("job-hooker.prod")).toBe("job_hooker_prod_cov");
  });

  it("stays inside the postgres identifier limit", () => {
    const name = scratchName("x".repeat(80));
    expect(name.length).toBeLessThanOrEqual(63);
    expect(name.endsWith("_cov")).toBe(true);
  });

  it("falls back when the name has nothing usable", () => {
    expect(scratchName("---")).toBe("___" + "_cov");
  });
});

describe("testEnv", () => {
  it("points the suite at the scratch database and turns the db tests on", () => {
    const env = testEnv({ PATH: "/bin" }, "postgres://u@h:5432/cov");
    expect(env.DATABASE_URL).toBe("postgres://u@h:5432/cov");
    expect(env.RUN_DB_TESTS).toBe("1");
    expect(env.PATH).toBe("/bin");
  });

  it("keeps an api token and cors list that are already set", () => {
    const env = testEnv({ API_TOKEN: "real", CORS_ORIGINS: "https://app.example" }, "u");
    expect(env.API_TOKEN).toBe("real");
    expect(env.CORS_ORIGINS).toBe("https://app.example");
  });

  it("defaults the values the route tests expect", () => {
    const env = testEnv({}, "u");
    expect(env.API_TOKEN).toBe("test-token");
    expect(env.CORS_ORIGINS).toBe("https://allowed.example");
  });
});

describe("the measured scope", () => {
  it("covers the packages, the scripts and the api", () => {
    expect([...TEST_PATHS]).toEqual(["packages/", "scripts/", "apps/api/src"]);
  });

  it("writes an lcov report the gate can read", () => {
    expect([...COVERAGE_FLAGS]).toContain("--coverage-reporter=lcov");
    expect([...COVERAGE_FLAGS]).toContain("--coverage-dir=coverage");
  });
});
