import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { submitApplicationForm } from "./submit-form.ts";

// A real Chromium is needed: this runs in the CI job that installs one
// (RUN_BROWSER_TESTS=1) and is skipped everywhere else.
const browserDescribe = process.env.RUN_BROWSER_TESTS === "1" ? describe : describe.skip;

const FIXTURES = join(import.meta.dir, "fixtures");
const ARTIFACTS = join(import.meta.dir, "..", "..", "..", "var", "artifacts");
const CONFIRMATION = join(ARTIFACTS, "submit-confirmation-test.png");
const RESUME = join(ARTIFACTS, "submit-test-resume.pdf");

const VALUES = { firstName: "Rohmad", email: "rohmad@example.com" };

browserDescribe("submitting a form in the browser", () => {
  let server: ReturnType<typeof Bun.serve>;
  let origin: string;

  beforeAll(async () => {
    const pages: Record<string, string> = {
      "/good": readFileSync(join(FIXTURES, "submit-good.html"), "utf8"),
      "/captcha": readFileSync(join(FIXTURES, "submit-captcha.html"), "utf8"),
      "/incomplete": readFileSync(join(FIXTURES, "submit-incomplete.html"), "utf8"),
    };
    await mkdir(ARTIFACTS, { recursive: true });
    await Bun.write(RESUME, "%PDF-1.4 submit test");
    server = Bun.serve({
      port: 0,
      fetch: (request) => {
        const path = new URL(request.url).pathname;
        const html = pages[path];
        return html
          ? new Response(html, { headers: { "content-type": "text/html" } })
          : new Response("not found", { status: 404 });
      },
    });
    origin = `http://127.0.0.1:${server.port}`;
  });

  afterAll(() => {
    server?.stop(true);
  });

  it("refuses to click without confirm: true", async () => {
    await expect(
      submitApplicationForm({
        url: `${origin}/good`,
        values: VALUES,
        screenshotPath: "/tmp/unused.png",
        allowedHosts: ["127.0.0.1"],
        confirm: false,
      }),
    ).rejects.toThrow(/confirm: true/);
  }, 60_000);

  it("fills, submits once and reads the confirmation", async () => {
    const report = await submitApplicationForm({
      url: `${origin}/good`,
      values: VALUES,
      resumePath: RESUME,
      screenshotPath: "/tmp/unused.png",
      confirmationScreenshotPath: CONFIRMATION,
      allowedHosts: ["127.0.0.1"],
      confirm: true,
    });

    expect(report.requiredMissing).toEqual([]);
    expect(report.status).toBe("submitted");
    expect(report.submitted).toBe(true);
    expect(report.confirmationText).toContain("Thank you for applying");
    expect(report.uploaded).toHaveLength(1);
    expect(existsSync(CONFIRMATION)).toBe(true);
  }, 90_000);

  it("stops at a captcha instead of clicking", async () => {
    const report = await submitApplicationForm({
      url: `${origin}/captcha`,
      values: VALUES,
      screenshotPath: "/tmp/unused.png",
      allowedHosts: ["127.0.0.1"],
      confirm: true,
    });

    expect(report.status).toBe("blocked");
    expect(report.submitted).toBe(false);
    expect(report.blockers).toContain("captcha");
  }, 60_000);

  it("refuses a form with a required field it cannot answer", async () => {
    const report = await submitApplicationForm({
      url: `${origin}/incomplete`,
      values: VALUES,
      screenshotPath: "/tmp/unused.png",
      allowedHosts: ["127.0.0.1"],
      confirm: true,
    });

    expect(report.status).toBe("incomplete");
    expect(report.submitted).toBe(false);
    expect(report.requiredMissing.length).toBeGreaterThan(0);
  }, 60_000);
});
