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
  it("memisahkan, merapikan, dan mendeduplikasi origin", () => {
    expect(
      parseCorsOrigins(" https://a.example, https://b.example ,https://a.example,, ")
    ).toEqual(["https://a.example", "https://b.example"]);
  });

  it("hanya mengembalikan origin yang terdaftar", () => {
    const allowed = parseCorsOrigins("https://a.example");
    expect(resolveCorsOrigin("https://a.example", allowed)).toBe("https://a.example");
    expect(resolveCorsOrigin("https://evil.example", allowed)).toBeUndefined();
    expect(resolveCorsOrigin(undefined, allowed)).toBeUndefined();
  });
});

describe("API token", () => {
  it("menerima Bearer dan X-API-Token", () => {
    expect(extractApiToken("Bearer rahasia", undefined)).toBe("rahasia");
    expect(extractApiToken(undefined, "rahasia")).toBe("rahasia");
    expect(extractApiToken(undefined, undefined)).toBeNull();
  });

  it("membandingkan token tanpa membocorkan panjang", () => {
    expect(tokenMatches("rahasia", "rahasia")).toBe(true);
    expect(tokenMatches("rahasia", "salah")).toBe(false);
    expect(tokenMatches("rahasia", "rahasia-panjang")).toBe(false);
    expect(tokenMatches("rahasia", null)).toBe(false);
  });
});

describe("sanitizeUploadFilename", () => {
  it("membuang path dan karakter berbahaya", () => {
    expect(sanitizeUploadFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeUploadFilename("cv Budi (final)!.pdf")).toBe("cv Budi (final)_.pdf");
    expect(sanitizeUploadFilename("")).toBe("cv");
  });

  it("membatasi panjang nama berkas", () => {
    expect(sanitizeUploadFilename("a".repeat(200))).toHaveLength(128);
  });
});

describe("rate limiter", () => {
  it("membatasi per key dan reset setelah window", () => {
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
