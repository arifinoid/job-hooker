/**
 * The blocked-portal list is written by the browser and enforced by the server.
 *
 * `apps/web/src/lib/domains.ts` mirrors `packages/core/src/domains.ts` because
 * the web app does not depend on the core package. This test is the guard: if
 * the two drift, a host the user blocks in the UI is not the host the search
 * filter compares against, and the button silently does nothing.
 */
import { describe, expect, it } from "bun:test";
import { normalizeDomain as serverNormalize } from "../packages/core/src/domains.ts";
import { normalizeDomain as webNormalize } from "../apps/web/src/lib/domains.ts";

const INPUTS = [
  "lemon.io",
  "https://lemon.io/jobs?ref=1",
  "  HTTPS://WWW.Lemon.IO/x  ",
  "//remotive.com/remote-jobs/engineering/x",
  "weworkremotely.com:443/jobs",
  "lemon.io.",
  "toptal.com",
  "",
  "   ",
  "lem on",
  "localhost",
  "not-a-domain",
  "http://",
];

describe("the blocked-portal normalizer", () => {
  it("gives the browser and the server the same answer", () => {
    for (const input of INPUTS) {
      expect(webNormalize(input), `input: ${JSON.stringify(input)}`).toBe(serverNormalize(input));
    }
  });

  it("turns the link of a posting into the host the button blocks", () => {
    expect(webNormalize("https://remotive.com/remote-jobs/engineering/acme-123")).toBe(
      "remotive.com",
    );
    expect(webNormalize("https://www.weworkremotely.com/remote-jobs/acme")).toBe(
      "weworkremotely.com",
    );
  });

  it("refuses text that would block more than it should", () => {
    expect(webNormalize("lem on")).toBeNull();
    expect(webNormalize("")).toBeNull();
    expect(webNormalize(null)).toBeNull();
    expect(webNormalize(undefined)).toBeNull();
  });
});
