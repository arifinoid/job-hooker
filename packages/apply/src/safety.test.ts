/**
 * The submit rule, enforced by a test.
 *
 * Until JH-086 this file said one thing: the autofill may write into fields
 * but never press a button. Auto-submit changed the rule, not the reason — a
 * form is sent by exactly one module, and only after the caller said yes.
 *
 * So the scan now has two halves:
 *
 *  - no file may contain a submit-capable call, except `submit-form.ts`
 *    (which presses the button), `dropdown.ts` (which clicks an option) and
 *    `apply-link.ts` (which clicks the posting's "Apply" control once, to find
 *    the real form behind an aggregator page — JH-093);
 *  - `submit-form.ts` must keep its two gates (explicit consent, submit
 *    allowlist), and nobody else may import it;
 *  - `dropdown.ts` may only click options of an open listbox, never a button;
 *  - `apply-link.ts` may only click a control whose whole text is an apply verb,
 *    and only returns a URL that passes the ATS allowlist.
 *
 * The browser smoke test (`packages/browser/src/smoke.ts`) is deliberately not
 * part of the scan: it drives a local test page, not an ATS form.
 */
import { describe, expect, it } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dir, "..", "..", "..");
const SCANNED_PACKAGES = [
  join(import.meta.dir, "../../autofill/src"),
  join(import.meta.dir, "."),
];

/** The only file allowed to press a button, and the only file allowed to be. */
const SUBMIT_RUNNER = join(import.meta.dir, "../../autofill/src/submit-form.ts");

/** The only file allowed to click, and it may only click an option. */
const DROPDOWN_PICKER = join(import.meta.dir, "../../autofill/src/dropdown.ts");

/** The only file allowed to click a button or link, and only an apply control. */
const APPLY_LINK = join(import.meta.dir, "../../autofill/src/apply-link.ts");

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

/** Every source file of the workspace, so imports can be traced. */
function workspaceSources(): string[] {
  const roots = ["packages", "apps", "scripts"].map((dir) => join(ROOT, dir));
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (entry === "node_modules" || entry === "dist" || entry.startsWith(".")) continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (full.endsWith(".ts") || full.endsWith(".tsx")) out.push(full);
    }
  };
  for (const root of roots) walk(root);
  return out;
}

describe("the submit rule", () => {
  it("has no submit-capable call outside the submit runner", () => {
    const offences: string[] = [];

    for (const dir of SCANNED_PACKAGES) {
      for (const file of collectFiles(dir)) {
        if (file === SUBMIT_RUNNER || file === DROPDOWN_PICKER || file === APPLY_LINK) continue;
        const source = readFileSync(file, "utf8");
        source.split("\n").forEach((line, index) => {
          for (const rule of FORBIDDEN) {
            if (rule.pattern.test(line)) {
              offences.push(
                `${relative(ROOT, file)}:${index + 1} ${rule.name}: ${line.trim()}`,
              );
            }
          }
        });
      }
    }

    expect(offences).toEqual([]);
  }, 30_000);

  it("keeps both gates in the submit runner", () => {
    const source = readFileSync(SUBMIT_RUNNER, "utf8");

    // The consent gate: no flag, no click.
    expect(source).toContain("options.confirm !== true");
    // The host gate: the runner has its own, narrower allowlist, and the
    // default stays SUBMIT_HOSTS even though the tests may override it.
    expect(source).toContain("const allowedHosts = options.allowedHosts ?? SUBMIT_HOSTS;");
    expect(source).toContain("assertAllowedUrl(options.url, allowedHosts)");
    // One click, then a confirmation window. A retry loop here would double-submit.
    expect(source).toContain("confirmationTimeoutMs");
  });

  it("only clicks an option, never a button", () => {
    const source = readFileSync(DROPDOWN_PICKER, "utf8");
    const clicks = source
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /\.click\s*\(/.test(line));

    expect(clicks.length).toBeGreaterThan(0);
    // Two clicks, both accounted for: the box (to open the list) and an option.
    expect(
      clicks.every((line) => /handle\.click\(\)/.test(line) || /option/i.test(line)),
    ).toBe(true);
    // The list it clicks into has to be an option list, not any element.
    expect(source).toContain('[role="option"]');
  }, 30_000);

  it("only clicks an apply control, once, and only returns an allowlisted URL", () => {
    const source = readFileSync(APPLY_LINK, "utf8");
    const clicks = source
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /\.click\s*\(/.test(line));

    // One click, on the control the anchored apply-verb matcher picked.
    expect(clicks).toHaveLength(1);
    expect(clicks[0]).toContain("found.handle.click(");
    expect(source).toContain("APPLY_TEXT");
    // The destination is checked against the allowlist before it is returned,
    // so the caller can never be handed a host it is not allowed to open.
    expect(source).toContain("isAllowedUrl(url, options.allowedHosts)");
    expect(source).toContain("isAllowedUrl(options.url, options.allowedHosts)");
  }, 30_000);

  it("is used by the apply submit module and nowhere else", () => {
    // The symbol is re-exported by the package barrel, so tracing imports is
    // not enough: the rule is about who may call the runner at all.
    const callers = workspaceSources()
      .filter((file) => !file.endsWith("submit-form.ts") && !file.endsWith(".test.ts"))
      .filter((file) => readFileSync(file, "utf8").includes("submitApplicationForm"))
      .map((file) => relative(ROOT, file));

    expect(callers).toEqual(["packages/apply/src/submit.ts"]);
  }, 30_000);
});
