/**
 * The submit rule, enforced by a test.
 *
 * The autofill may write into fields. It may never press a button: the user
 * reviews the form and submits by hand (FR-APPLY AC2, NFR-8).
 *
 * A test that checks the behaviour of one function is not enough — a new file
 * could add a click. So this test scans the source of the packages that touch
 * an ATS form for the patterns that would submit it.
 *
 * The browser smoke test (`packages/browser/src/smoke.ts`) is deliberately not
 * part of the scan: it drives a local test page, not an ATS form.
 */
import { describe, expect, it } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const SCANNED_PACKAGES = [
  join(import.meta.dir, "../../autofill/src"),
  join(import.meta.dir, "."),
];

const FORBIDDEN: { name: string; pattern: RegExp }[] = [
  { name: "element click", pattern: /\.click\s*\(/ },
  { name: "form submit", pattern: /\.submit\s*\(/ },
  { name: "requestSubmit", pattern: /requestSubmit\s*\(/ },
  { name: "keyboard press", pattern: /\.press\s*\(/ },
];

function collectFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectFiles(full));
      continue;
    }
    if (full.endsWith(".ts") && !full.endsWith(".test.ts")) out.push(full);
  }
  return out;
}

describe("the autofill can never submit a form", () => {
  it("has no submit-capable call in the packages that fill ATS forms", () => {
    const offences: string[] = [];

    for (const dir of SCANNED_PACKAGES) {
      for (const file of collectFiles(dir)) {
        const source = readFileSync(file, "utf8");
        source.split("\n").forEach((line, index) => {
          for (const rule of FORBIDDEN) {
            if (rule.pattern.test(line)) {
              offences.push(`${file}:${index + 1} ${rule.name}: ${line.trim()}`);
            }
          }
        });
      }
    }

    expect(offences).toEqual([]);
  });
});
