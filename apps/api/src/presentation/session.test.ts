import { describe, expect, it } from "bun:test";
import {
  clearSessionCookieHeader,
  createSessionCookie,
  readCookie,
  SESSION_COOKIE_NAME,
  sessionCookieHeader,
  verifySessionCookie,
} from "./session.ts";

const env = { API_TOKEN: "test-token" };

describe("session cookies", () => {
  it("round-trips a session", () => {
    const cookie = createSessionCookie("user-1", env);
    const payload = verifySessionCookie(cookie, env);
    expect(payload?.userId).toBe("user-1");
    expect(payload?.expiresAt).toBeGreaterThan(Date.now());
  });

  it("rejects a cookie signed with another key", () => {
    const cookie = createSessionCookie("user-1", { API_TOKEN: "other-token" });
    expect(verifySessionCookie(cookie, env)).toBeNull();
  });

  it("rejects a tampered cookie", () => {
    const cookie = createSessionCookie("user-1", env);
    const tampered = `${cookie.slice(0, -1)}${cookie.endsWith("a") ? "b" : "a"}`;
    expect(verifySessionCookie(tampered, env)).toBeNull();
  });

  it("rejects an expired session", () => {
    const cookie = createSessionCookie("user-1", env, -10);
    expect(verifySessionCookie(cookie, env)).toBeNull();
  });

  it("rejects garbage input", () => {
    expect(verifySessionCookie(undefined, env)).toBeNull();
    expect(verifySessionCookie("", env)).toBeNull();
    expect(verifySessionCookie("no-signature", env)).toBeNull();
  });

  it("rejects a cookie when no signing key is configured", () => {
    const cookie = createSessionCookie("user-1", env);
    expect(verifySessionCookie(cookie, {})).toBeNull();
  });

  it("falls back to API_TOKEN when SESSION_SECRET is empty", () => {
    const cookie = createSessionCookie("user-1", { API_TOKEN: "test-token", SESSION_SECRET: "" });
    expect(verifySessionCookie(cookie, { API_TOKEN: "test-token", SESSION_SECRET: "" })?.userId).toBe(
      "user-1",
    );
  });

  it("builds an HttpOnly cookie header", () => {
    const header = sessionCookieHeader("user-1", env);
    expect(header).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Strict");
    expect(header).not.toContain("Secure");
  });

  it("adds Secure when the request is https", () => {
    expect(sessionCookieHeader("user-1", env, true)).toContain("Secure");
  });

  it("clears the cookie with Max-Age=0", () => {
    expect(clearSessionCookieHeader()).toContain("Max-Age=0");
  });

  it("reads a cookie value from a Cookie header", () => {
    expect(readCookie(`a=1; ${SESSION_COOKIE_NAME}=abc; b=2`, SESSION_COOKIE_NAME)).toBe("abc");
    expect(readCookie("a=1", SESSION_COOKIE_NAME)).toBeUndefined();
    expect(readCookie(undefined, SESSION_COOKIE_NAME)).toBeUndefined();
  });
});
