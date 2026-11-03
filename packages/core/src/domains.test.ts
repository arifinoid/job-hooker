import { describe, expect, it } from "bun:test";
import { DEFAULT_BLOCKED_DOMAINS, normalizeDomain, normalizeDomains } from "./domains.ts";

describe("normalizeDomain", () => {
  it("keeps a bare host as it is", () => {
    expect(normalizeDomain("lemon.io")).toBe("lemon.io");
  });

  it("reads the host out of whatever was pasted", () => {
    expect(normalizeDomain("https://lemon.io/jobs?ref=1")).toBe("lemon.io");
    expect(normalizeDomain("  HTTPS://WWW.Lemon.IO/x  ")).toBe("lemon.io");
    expect(normalizeDomain("//remotive.com/remote-jobs")).toBe("remotive.com");
    expect(normalizeDomain("weworkremotely.com:443/jobs")).toBe("weworkremotely.com");
    expect(normalizeDomain("lemon.io.")).toBe("lemon.io");
  });

  it("refuses anything that is not a domain", () => {
    expect(normalizeDomain("")).toBeNull();
    expect(normalizeDomain("   ")).toBeNull();
    expect(normalizeDomain("lem on")).toBeNull();
    expect(normalizeDomain("localhost")).toBeNull();
    expect(normalizeDomain("not-a-domain")).toBeNull();
    expect(normalizeDomain("http://")).toBeNull();
  });
});

describe("normalizeDomains", () => {
  it("drops duplicates, including ones that differ only by URL parts", () => {
    expect(normalizeDomains(["Lemon.io", "https://www.lemon.io/jobs", "lemon.io"])).toEqual([
      "lemon.io",
    ]);
  });

  it("keeps the order the user typed and skips what cannot be blocked", () => {
    expect(normalizeDomains(["remotive.com", "oops", "weworkremotely.com"])).toEqual([
      "remotive.com",
      "weworkremotely.com",
    ]);
  });

  it("returns an empty list when everything was invalid", () => {
    expect(normalizeDomains(["", "nope"])).toEqual([]);
  });
});

describe("the default blocklist", () => {
  it("is already normalized, so storing it again changes nothing", () => {
    expect(normalizeDomains([...DEFAULT_BLOCKED_DOMAINS])).toEqual([...DEFAULT_BLOCKED_DOMAINS]);
  });
});
