/**
 * Read-only smoke test of the running API.
 *
 * It only reads: a smoke test that writes changes the data of the user it runs
 * against, so every write belongs in a test with its own database instead.
 *
 * Run it against the compose stack:
 *   docker compose exec api bun run scripts/smoke-api.ts
 */
const API = process.env.SMOKE_API_URL ?? "http://localhost:3000";

let failures = 0;

function report(name: string, ok: boolean, detail: string): void {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name.padEnd(44)} ${detail}`);
}

async function get(path: string): Promise<{ status: number; body: any }> {
  const res = await fetch(API + path);
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

{
  const res = await get("/api/health");
  report("GET /api/health", res.status === 200, `status=${res.status}`);
}

{
  const res = await get("/api/jobs/search?limit=1");
  const rows = Array.isArray(res.body?.data) ? res.body.data.length : 0;
  report("GET /api/jobs/search", res.status === 200, `status=${res.status} rows=${rows}`);
}

{
  const res = await get("/api/applications?limit=1");
  const rows = Array.isArray(res.body?.data) ? res.body.data.length : 0;
  report("GET /api/applications", res.status === 200, `status=${res.status} rows=${rows}`);
}

{
  const res = await get("/api/settings");
  const data = res.body?.data ?? {};
  const hasWebhook = data.hasAlertWebhook === true;
  report(
    "GET /api/settings",
    res.status === 200 && typeof hasWebhook === "boolean",
    `status=${res.status} hasAlertWebhook=${hasWebhook}`,
  );
}

{
  const res = await get("/api/answers");
  const data = res.body?.data ?? {};
  const fields = Object.keys(data).length;
  report("GET /api/answers", res.status === 200 && fields > 0, `status=${res.status} fields=${fields}`);
}

console.log(failures === 0 ? "API SMOKE OK" : `${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
