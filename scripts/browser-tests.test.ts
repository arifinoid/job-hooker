/**
 * Guard for the browser test runner.
 *
 * The runner decides between a local Chromium and the compose image, and the
 * docker path mounts the working tree over /app. A wrong mount would test the
 * code baked into the image instead of the code being edited.
 */
import { describe, expect, it } from "bun:test";
import { TEST_PATHS, chooseRunner, dockerArgs } from "./browser-tests.ts";

describe("chooseRunner", () => {
  it("uses a local Chromium when it starts", () => {
    expect(chooseRunner({ chromium: true, docker: true })).toBe("local");
    expect(chooseRunner({ chromium: true, docker: false })).toBe("local");
  });

  it("falls back to docker when the browser is missing", () => {
    expect(chooseRunner({ chromium: false, docker: true })).toBe("docker");
  });

  it("reports nothing usable when neither exists", () => {
    expect(chooseRunner({ chromium: false, docker: false })).toBeNull();
  });
});

describe("dockerArgs", () => {
  const args = dockerArgs("/repo");

  it("runs the api service without starting its dependencies", () => {
    expect(args.slice(0, 2)).toEqual(["compose", "run"]);
    expect(args).toContain("--no-deps");
    expect(args[args.indexOf("--rm")]).toBe("--rm");
    expect(args).toContain("api");
  });

  it("mounts the working tree over /app", () => {
    const index = args.indexOf("-v");
    expect(args[index + 1]).toBe("/repo:/app");
  });

  it("turns the browser tests on", () => {
    const index = args.indexOf("-e");
    expect(args[index + 1]).toBe("RUN_BROWSER_TESTS=1");
  });

  it("runs bun test on the browser packages", () => {
    const index = args.indexOf("test");
    expect(args.slice(index + 1, index + 1 + TEST_PATHS.length)).toEqual([...TEST_PATHS]);
  });

  it("passes extra arguments through", () => {
    expect(dockerArgs("/repo", ["--reporter=junit"])).toContain("--reporter=junit");
  });
});

describe("the covered packages", () => {
  it("are the two that need a real browser", () => {
    expect([...TEST_PATHS]).toEqual(["packages/autofill", "packages/apply"]);
  });
});
