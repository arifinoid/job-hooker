import { describe, expect, it } from "bun:test";
import {
  createRateLimiter,
  extractApiToken,
  parseCorsOrigins,
  resolveCorsOrigin,
  sanitizeUploadFilename,
  tokenMatches,
} from "./security";

describe("CORS allowlist", () => {
  it("splits, trims, and deduplicates origins", () => {
    expect(
      parseCorsOrigins(" https://a.example, https://b.example ,https://a.example,, ")
    ).toEqual(["https://a.example", "https://b.example"]);
  });

  it("only returns registered origins", () => {
    const allowed = parseCorsOrigins("https://a.example");
    expect(resolveCorsOrigin("https://a.example", allowed)).toBe("https://a.example");
    expect(resolveCorsOrigin("https://evil.example", allowed)).toBeUndefined();
    expect(resolveCorsOrigin(undefined, allowed)).toBeUndefined();
  });
});

describe("API token", () => {
  it("accepts Bearer and X-API-Token", () => {
    expect(extractApiToken("Bearer secret-token", undefined)).toBe("secret-token");
    expect(extractApiToken(undefined, "secret-token")).toBe("secret-token");
    expect(extractApiToken(undefined, undefined)).toBeNull();
  });

  it("compares tokens without leaking length", () => {
    expect(tokenMatches("secret-token", "secret-token")).toBe(true);
    expect(tokenMatches("secret-token", "wrong-token")).toBe(false);
    expect(tokenMatches("secret-token", "secret-token-longer")).toBe(false);
    expect(tokenMatches("secret-token", null)).toBe(false);
  });
});

describe("sanitizeUploadFilename", () => {
  it("strips paths and dangerous characters", () => {
    expect(sanitizeUploadFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeUploadFilename("cv Budi (final)!.pdf")).toBe("cv Budi (final)_.pdf");
    expect(sanitizeUploadFilename("")).toBe("cv");
  });

  it("limits filename length", () => {
    expect(sanitizeUploadFilename("a".repeat(200))).toHaveLength(128);
  });
});

describe("rate limiter", () => {
  it("limits per key and resets after the window", () => {
    let now = 1_000;
    const limit = createRateLimiter({ max: 2, windowMs: 1_000, now: () => now });

    expect(limit("ip-a")).toMatchObject({ allowed: true, remaining: 1 });
    expect(limit("ip-a")).toMatchObject({ allowed: true, remaining: 0 });
    expect(limit("ip-a")).toMatchObject({ allowed: false, retryAfter: 1 });

    expect(limit("ip-b").allowed).toBe(true);

    now += 1_000;
    expect(limit("ip-a")).toMatchObject({ allowed: true, remaining: 1 });
  });
});
