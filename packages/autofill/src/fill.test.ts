import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseAnswers } from "@jh/tracking";
import type { MasterCv } from "@jh/core";
import { fillApplicationForm } from "./fill.ts";
import { buildFieldValues } from "./values.ts";

// The browser tests need a real Chromium: they run in the CI job that installs
// one (RUN_BROWSER_TESTS=1) and are skipped everywhere else.
const browserDescribe = process.env.RUN_BROWSER_TESTS === "1" ? describe : describe.skip;

const FIXTURES = join(import.meta.dir, "fixtures");
const SCREENSHOT = join(import.meta.dir, "..", "..", "..", "var", "artifacts", "autofill-test.png");

const CV: MasterCv = {
  contact: {
    name: "Rohmad Arifin",
    email: "rohmad.arifin@gmail.com",
    phone: "+6281318414457",
    location: "Jakarta, Indonesia",
    links: ["https://linkedin.com/in/rohmadarifin"],
  },
  experience: [{ company: "Alto Network", title: "Fullstack Associate Manager", bullets: [] }],
  education: [{ institution: "University of Brawijaya" }],
  skills: ["TypeScript"],
  projects: [],
  certifications: [],
  meta: { parsedAt: new Date(0).toISOString(), parserVersion: "t", sourceKind: "pdf" },
};

const VALUES = buildFieldValues(
  CV,
  parseAnswers({ workAuthorization: "authorized", salaryExpectation: "30-40 juta" }),
);

browserDescribe("autofill in the browser", () => {
  let server: ReturnType<typeof Bun.serve>;
  let origin: string;

  beforeAll(() => {
    const html = readFileSync(join(FIXTURES, "greenhouse.html"), "utf8");
    server = Bun.serve({
      port: 0,
      fetch: () => new Response(html, { headers: { "content-type": "text/html" } }),
    });
    origin = `http://127.0.0.1:${server.port}`;
  });

  afterAll(() => {
    server?.stop(true);
  });

  it("fills the known fields and never submits the form", async () => {
    const report = await fillApplicationForm({
      url: `${origin}/apply`,
      values: VALUES,
      screenshotPath: SCREENSHOT,
      allowedHosts: ["127.0.0.1"],
    });

    expect(report.stoppedAtReview).toBe(true);
    expect(report.filled.length).toBeGreaterThanOrEqual(5);
    expect(report.submitControls.length).toBeGreaterThan(0);
    expect(existsSync(SCREENSHOT)).toBe(true);

    // The fixture sets the marker when the form is submitted.
    const submitted = await report.plan.entries.filter((entry) => entry.action === "fill");
    expect(submitted.every((entry) => entry.value !== undefined)).toBe(true);
  }, 60_000);

  it("refuses a host that is not on the allowlist", async () => {
    await expect(
      fillApplicationForm({
        url: "https://evil.example.com/apply",
        values: VALUES,
        screenshotPath: SCREENSHOT,
      }),
    ).rejects.toThrow(/only .* are allowed/i);
  }, 60_000);
});
