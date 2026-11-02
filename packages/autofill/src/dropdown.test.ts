import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chooseOption } from "./dropdown.ts";
import { openFilledForm } from "./fill.ts";

// A real Chromium is needed: this runs in the CI job that installs one
// (RUN_BROWSER_TESTS=1) and is skipped everywhere else.
const browserDescribe = process.env.RUN_BROWSER_TESTS === "1" ? describe : describe.skip;

const FIXTURES = join(import.meta.dir, "fixtures");
const ARTIFACTS = join(import.meta.dir, "..", "..", "..", "var", "artifacts");

describe("chooseOption", () => {
  it("takes the exact option when there is one", () => {
    expect(chooseOption(["Remote", "Hybrid", "On-site"], "Hybrid")).toBe(1);
  });

  it("lets a short answer match a longer option", () => {
    // Greenhouse asks "Are you authorized to work...?" and answers with Yes/No.
    const options = ["Yes", "No"];
    expect(chooseOption(options, "Yes, I am authorized to work in this country")).toBe(0);
    expect(chooseOption(options, "No, I would require visa sponsorship")).toBe(1);
  });

  it("lets a longer answer match a shorter option", () => {
    expect(chooseOption(["Jakarta", "Kuala Lumpur"], "Jakarta, Indonesia")).toBe(0);
  });

  it("prefers the most specific option when two could answer", () => {
    expect(chooseOption(["Indonesia", "Jakarta, Indonesia"], "Jakarta, Indonesia")).toBe(1);
  });

  it("refuses to guess when nothing answers the value", () => {
    expect(chooseOption(["Yes", "No"], "Maybe")).toBe(-1);
    expect(chooseOption([], "Yes")).toBe(-1);
    expect(chooseOption(["Yes", "No"], "")).toBe(-1);
  });
});

browserDescribe("picking an option in the browser", () => {
  let server: ReturnType<typeof Bun.serve>;
  let origin: string;

  beforeAll(async () => {
    const html = readFileSync(join(FIXTURES, "greenhouse-select.html"), "utf8");
    await mkdir(ARTIFACTS, { recursive: true });
    server = Bun.serve({
      port: 0,
      fetch: () => new Response(html, { headers: { "content-type": "text/html" } }),
    });
    origin = `http://127.0.0.1:${server.port}`;
  });

  afterAll(() => {
    server?.stop(true);
  });

  it("opens the list and clicks the option that answers the value", async () => {
    const opened = await openFilledForm({
      url: `${origin}/apply`,
      values: { city: "Jakarta, Indonesia" },
      screenshotPath: join(ARTIFACTS, "dropdown-test.png"),
      allowedHosts: ["127.0.0.1"],
    });

    const shown = await opened.page.textContent(".select__single-value");
    await opened.browser.close();

    expect(shown?.trim()).toBe("Jakarta, Indonesia");
    expect(opened.report.filled).toHaveLength(1);
    // The value stuck, so the form has nothing left to complain about.
    expect(opened.report.requiredMissing).toEqual([]);
  }, 60_000);

  it("reports a dropdown that has no matching option instead of filling it", async () => {
    const opened = await openFilledForm({
      url: `${origin}/apply`,
      values: { city: "Reykjavik, Iceland" },
      screenshotPath: join(ARTIFACTS, "dropdown-test.png"),
      allowedHosts: ["127.0.0.1"],
    });

    await opened.browser.close();

    expect(opened.report.filled).toEqual([]);
    expect(opened.report.skipped.join(" ")).toMatch(/no option/);
    expect(opened.report.requiredMissing).toEqual(["Location (City)*"]);
  }, 60_000);
});
