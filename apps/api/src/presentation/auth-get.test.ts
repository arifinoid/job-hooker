import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import app from "./routes";
import { createSessionCookie, SESSION_COOKIE_NAME } from "./session";

type Peer = {
  requestIP: () => { address: string; family: "IPv4" | "IPv6"; port: number };
};

function peer(address: string): Peer {
  return {
    requestIP: () => ({
      address,
      family: address.includes(":") ? "IPv6" : "IPv4",
      port: 1000,
    }),
  };
}

const local = peer("127.0.0.1");
const remote = peer("203.0.113.10");

const piiReads = [
  "/api/cv",
  "/api/cv/current",
  "/api/cv/versions",
  "/api/applications",
  "/api/applications/job/00000000-0000-4000-8000-000000000001",
  "/api/applications/followup",
  "/api/applications/stats",
  "/api/apply/review/00000000-0000-4000-8000-000000000001",
  "/api/apply/screenshot/00000000-0000-4000-8000-000000000001",
  "/api/variants/00000000-0000-4000-8000-000000000001/render/pdf",
  "/api/answers",
  "/api/settings",
  "/api/privacy/export",
];

const previous = {
  authDisabled: process.env.AUTH_DISABLED,
  apiToken: process.env.API_TOKEN,
  sessionSecret: process.env.SESSION_SECRET,
};

beforeEach(() => {
  process.env.AUTH_DISABLED = "1";
  delete process.env.API_TOKEN;
  delete process.env.SESSION_SECRET;
});

afterAll(() => {
  if (previous.authDisabled === undefined) delete process.env.AUTH_DISABLED;
  else process.env.AUTH_DISABLED = previous.authDisabled;
  if (previous.apiToken === undefined) delete process.env.API_TOKEN;
  else process.env.API_TOKEN = previous.apiToken;
  if (previous.sessionSecret === undefined) delete process.env.SESSION_SECRET;
  else process.env.SESSION_SECRET = previous.sessionSecret;
});

describe("PII GET auth (JH-066)", () => {
  it("rejects PII reads from a remote peer when auth is disabled", async () => {
    for (const path of piiReads) {
      const response = await app.request(path, {}, remote);
      expect(response.status).toBe(503);
      expect(((await response.json()) as { code?: string }).code).toBe(
        "API_NOT_CONFIGURED",
      );
    }
  });

  it("does not trust forwarded headers to mark a remote peer as local", async () => {
    const response = await app.request(
      "/api/cv/not-a-route",
      { headers: { "x-forwarded-for": "127.0.0.1", "x-real-ip": "127.0.0.1" } },
      remote,
    );
    expect(response.status).toBe(503);
  });

  it("lets loopback read PII while auth is disabled", async () => {
    for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
      const response = await app.request("/api/cv/not-a-route", {}, peer(address));
      expect(response.status).toBe(404);
    }
  });

  it("keeps public reads open from a remote peer", async () => {
    expect((await app.request("/api/health", {}, remote)).status).toBe(200);
    expect((await app.request("/api/privacy/policy", {}, remote)).status).toBe(200);
  });

  it("reports a missing token for PII reads when auth is enabled", async () => {
    process.env.AUTH_DISABLED = "0";
    const response = await app.request("/api/cv/not-a-route", {}, remote);
    expect(response.status).toBe(503);
    expect(((await response.json()) as { code?: string }).code).toBe(
      "API_NOT_CONFIGURED",
    );
  });

  it("requires and validates a token for PII reads when auth is enabled", async () => {
    process.env.AUTH_DISABLED = "0";
    process.env.API_TOKEN = "test-token";

    const missing = await app.request("/api/cv/not-a-route", {}, remote);
    expect(missing.status).toBe(401);
    expect(((await missing.json()) as { code?: string }).code).toBe("AUTH_REQUIRED");

    const invalid = await app.request(
      "/api/cv/not-a-route",
      { headers: { authorization: "Bearer wrong-token" } },
      remote,
    );
    expect(invalid.status).toBe(403);
    expect(((await invalid.json()) as { code?: string }).code).toBe(
      "INVALID_API_TOKEN",
    );

    const valid = await app.request(
      "/api/cv/not-a-route",
      { headers: { authorization: "Bearer test-token" } },
      remote,
    );
    expect(valid.status).toBe(404);
  });

  it("accepts a session cookie for PII reads", async () => {
    process.env.AUTH_DISABLED = "0";
    process.env.API_TOKEN = "test-token";
    process.env.SESSION_SECRET = "session-secret";

    const cookie = `${SESSION_COOKIE_NAME}=${createSessionCookie("user-1")}`;
    const response = await app.request(
      "/api/cv/not-a-route",
      { headers: { cookie } },
      remote,
    );
    expect(response.status).toBe(404);
  });
});
