import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { followApplyLink } from "./apply-link.ts";

// A real Chromium is needed: this runs in the CI job that installs one
// (RUN_BROWSER_TESTS=1) and is skipped everywhere else.
const browserDescribe = process.env.RUN_BROWSER_TESTS === "1" ? describe : describe.skip;

const FIXTURES = join(import.meta.dir, "fixtures");
// The posting is served on 127.0.0.1 and the form on localhost, so the start
// page is outside the allowlist exactly like a real aggregator page is.
const POSTING_HOST = "127.0.0.1";
const FORM_HOST = "localhost";
const ALLOWED = [FORM_HOST];

browserDescribe("following the apply control of a posting page", () => {
  let server: ReturnType<typeof Bun.serve>;
  let origin: string;
  let formUrl: string;

  beforeAll(() => {
    const pages: Record<string, string> = {
      "/direct": readFileSync(join(FIXTURES, "apply-link-direct.html"), "utf8"),
      "/popup": readFileSync(join(FIXTURES, "apply-link-popup.html"), "utf8"),
      "/modal": readFileSync(join(FIXTURES, "apply-link-modal.html"), "utf8"),
      "/none": readFileSync(join(FIXTURES, "apply-link-none.html"), "utf8"),
    };
    server = Bun.serve({
      port: 0,
      fetch: (request) => {
        const path = new URL(request.url).pathname;
        if (path === "/apply-form") {
          return new Response(
            '<html><body><form><input name="firstName"></form></body></html>',
            { headers: { "content-type": "text/html" } },
          );
        }
        const html = pages[path];
        if (!html) return new Response("not found", { status: 404 });
        // The form lives on another host name so the posting page itself is
        // not already allowlisted.
        const rendered = html.replaceAll("__FORM__", `http://${FORM_HOST}:${server.port}/apply-form`);
        return new Response(rendered, { headers: { "content-type": "text/html" } });
      },
    });
    origin = `http://${POSTING_HOST}:${server.port}`;
    formUrl = `http://${FORM_HOST}:${server.port}/apply-form`;
  });

  afterAll(() => {
    server?.stop(true);
  });

  it("returns the URL of a plain apply link", async () => {
    const result = await followApplyLink({ url: `${origin}/direct`, allowedHosts: ALLOWED, waitMs: 300 });
    expect(result.url).toBe(formUrl);
    expect(result.control).toBe("Apply now");
  }, 60_000);

  it("follows a control that opens the form in a new tab", async () => {
    const result = await followApplyLink({ url: `${origin}/popup`, allowedHosts: ALLOWED, waitMs: 300 });
    expect(result.url).toBe(formUrl);
    expect(result.control).toBe("Apply for this job");
  }, 60_000);

  it("finds the form a modal loads in an iframe", async () => {
    const result = await followApplyLink({ url: `${origin}/modal`, allowedHosts: ALLOWED, waitMs: 1_500 });
    expect(result.url).toBe(formUrl);
    expect(result.control).toBe("Apply");
  }, 60_000);

  it("ignores controls that are not apply verbs", async () => {
    const result = await followApplyLink({ url: `${origin}/none`, allowedHosts: ALLOWED, waitMs: 300 });
    expect(result.url).toBeNull();
    expect(result.reason).toContain("No apply control");
  }, 60_000);

  it("returns an allowlisted URL without opening a browser", async () => {
    const result = await followApplyLink({
      url: "https://job-boards.greenhouse.io/acme/jobs/1",
      allowedHosts: ["greenhouse.io"],
    });
    expect(result).toEqual({
      url: "https://job-boards.greenhouse.io/acme/jobs/1",
      control: null,
      reason: null,
    });
  }, 30_000);
});
