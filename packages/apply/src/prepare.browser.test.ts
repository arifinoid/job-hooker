/**
 * The apply runner against a real browser.
 *
 * The unit tests use a fake filler; this one drives the real Playwright
 * filler against a local form, so the whole path (open, fill, screenshot,
 * stop) is proven in the CI job that installs Chromium.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Sql } from "@jh/db";
import { buildFieldValues } from "@jh/autofill";
import { parseAnswers } from "@jh/tracking";
import { prepareApplication } from "./prepare.ts";

const browserDescribe = process.env.RUN_BROWSER_TESTS === "1" ? describe : describe.skip;

const FIXTURES = join(import.meta.dir, "../../autofill/src/fixtures");
const OUTPUT_DIR = join(import.meta.dir, "..", "..", "..", "var", "artifacts");

const noDb = undefined as unknown as Sql;

const VALUES = buildFieldValues(
  {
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
  } as never,
  parseAnswers({ workAuthorization: "authorized", salaryExpectation: "30-40 juta" }),
);

browserDescribe("prepareApplication in the browser", () => {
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

  it("fills the form, takes the review screenshot and stops", async () => {
    const result = await prepareApplication(noDb, {
      userId: "user-1",
      applicationId: "browser-test",
      outputDir: OUTPUT_DIR,
      allowedHosts: ["127.0.0.1"],
      deps: {
        loadTarget: async () => ({
          applicationId: "browser-test",
          jobId: "job-1",
          title: "Backend Engineer",
          company: "Acme",
          url: `${origin}/apply`,
          values: VALUES,
          bank: [],
        }),
        saveReport: async () => {},
      },
    });

    expect(result.status).toBe("prepared");
    expect(result.stoppedAtReview).toBe(true);
    expect(result.filled.length).toBeGreaterThanOrEqual(5);
    expect(result.submitControls.length).toBeGreaterThan(0);
    expect(result.screenshotPath).toBeTruthy();
    expect(existsSync(result.screenshotPath!)).toBe(true);
  }, 60_000);
});
