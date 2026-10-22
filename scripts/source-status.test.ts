/**
 * The status of a source on the Settings page (JH-055).
 *
 * The page looked for "success", a status the API never sends: the API sends
 * the `ConnectorStatus` of `packages/core` ("running", "ok", "degraded",
 * "failed"). Every source therefore showed a gray dot, whatever the run did.
 *
 * The mapping now lives in one module, `apps/web/src/lib/source-status.ts`,
 * and this test is the guard: the web app has no test runner, but `scripts/`
 * can import a plain module from the web app.
 */
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  sourceDotClass,
  sourceTextClass,
  sourceTone,
} from "../apps/web/src/lib/source-status.ts";

const ROOT = resolve(import.meta.dir, "..");
const SETTINGS = join(ROOT, "apps", "web", "src", "pages", "settings.tsx");
const CORE_TYPES = join(ROOT, "packages", "core", "src", "types.ts");

/** The statuses the core defines. */
function coreStatuses(): string[] {
  const source = readFileSync(CORE_TYPES, "utf8");
  const match = /export type ConnectorStatus = ([^;]+);/.exec(source);
  if (!match) throw new Error("packages/core does not define ConnectorStatus");
  return match[1]!
    .split("|")
    .map((status) => status.trim().replace(/^"|"$/g, ""));
}

describe("the source status", () => {
  it("knows every status the core defines", () => {
    const statuses = coreStatuses();
    expect(statuses.length).toBeGreaterThan(0);
    for (const status of statuses) {
      expect(sourceTone(status), `no tone for ${status}`).not.toBe("unknown");
    }
  });

  it("shows a different color for every status", () => {
    const statuses = coreStatuses();
    const dots = statuses.map((status) => sourceDotClass(status));
    expect(new Set(dots).size, `same color for every status: ${dots.join(", ")}`).toBe(
      statuses.length,
    );
  });

  it("does not confuse a healthy run with a broken one", () => {
    expect(sourceTone("ok")).toBe("ok");
    expect(sourceTone("failed")).toBe("error");
    expect(sourceTone("degraded")).toBe("warn");
    expect(sourceTone("running")).toBe("busy");
  });

  it("falls back to the neutral tone for a status it does not know", () => {
    expect(sourceTone("success")).toBe("unknown");
    expect(sourceDotClass("success")).toBe("bg-gray-400");
    expect(sourceTextClass("success")).toBe("text-gray-600");
  });

  it("is what the Settings page uses", () => {
    const page = readFileSync(SETTINGS, "utf8");
    expect(page).toContain("sourceDotClass(source.lastStatus)");
    expect(page).toContain("sourceTextClass(source.lastStatus)");
    // The old value the API never sends.
    expect(page).not.toContain("'success'");
  });
});
