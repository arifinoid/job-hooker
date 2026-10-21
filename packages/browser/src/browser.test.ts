import { describe, expect, it } from "bun:test";
import { chromiumAvailable, resolveChromiumExecutable } from "./index.ts";

describe("resolveChromiumExecutable", () => {
  it("returns either a usable binary or null", () => {
    const resolved = resolveChromiumExecutable();
    if (resolved === null) {
      expect(chromiumAvailable()).toBe(false);
      return;
    }
    expect(resolved.path.length).toBeGreaterThan(0);
    expect(["env", "playwright", "docker-image"]).toContain(resolved.source);
  });

  it("prefers an explicit CHROME_PATH override", () => {
    const previous = process.env.CHROME_PATH;
    process.env.CHROME_PATH = "/definitely/not/a/real/chromium";
    try {
      // The override does not exist on disk, so it must be ignored.
      const resolved = resolveChromiumExecutable();
      expect(resolved?.path).not.toBe("/definitely/not/a/real/chromium");
    } finally {
      if (previous === undefined) delete process.env.CHROME_PATH;
      else process.env.CHROME_PATH = previous;
    }
  });
});
