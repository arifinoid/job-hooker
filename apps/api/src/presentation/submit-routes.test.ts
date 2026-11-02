import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import app from "./routes";

/**
 * The submit route's refusal paths (JH-086).
 *
 * These run without a database on purpose: the consent and id checks happen
 * before anything is loaded, and they are the part a client depends on.
 */
const TOKEN = "test-token";
const auth = { Authorization: `Bearer ${TOKEN}` };

// CI runs without AUTH_DISABLED, so the route answers 503 API_NOT_CONFIGURED
// unless a token exists. The middleware reads the env per request, so setting
// it here is enough, and the old value is restored afterwards.
const previousToken = process.env.API_TOKEN;
beforeAll(() => {
  process.env.API_TOKEN = TOKEN;
});
afterAll(() => {
  if (previousToken === undefined) delete process.env.API_TOKEN;
  else process.env.API_TOKEN = previousToken;
});

function post(body: unknown) {
  return app.request("/api/apply/submit", {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/apply/submit", () => {
  it("refuses a send without confirm: true", async () => {
    const response = await post({
      jobId: "0d0eed22-0d33-40ed-990b-1d4b8251fe47",
      confirm: false,
    });

    expect(response.status).toBe(400);
    const body = (await response.json()) as { code: string };
    expect(body.code).toBe("SUBMIT_CONSENT_REQUIRED");
  });

  it("refuses a send that names nothing", async () => {
    const response = await post({ confirm: true });

    expect(response.status).toBe(400);
    const body = (await response.json()) as { code: string };
    expect(body.code).toBe("JOB_ID_OR_APPLICATION_ID_REQUIRED");
  });

  it("rejects a malformed body", async () => {
    const response = await post({ confirm: "yes" });

    expect(response.status).toBe(400);
  });
});
