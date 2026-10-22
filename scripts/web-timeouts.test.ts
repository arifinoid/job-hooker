/**
 * A long request has to survive two timeouts that live in front of the API:
 * the timeout of axios in the browser and the timeout of nginx in front of
 * it. Both cut the request off while the server is still working, and the
 * browser only shows "timeout of 30000ms exceeded" — the work itself is
 * thrown away.
 *
 * That is what happened with the ingest (JH-041): it walks every source and
 * takes minutes, but the call had no timeout of its own, so it died at the
 * 30s of axios while the API was happily inserting the jobs.
 *
 * This test is the guard for that: every call that takes minutes needs a
 * timeout of its own, and nginx has to wait at least as long as the browser.
 */
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const NGINX_CONF = join(ROOT, "apps", "web", "nginx.conf");
const WEB_API = join(ROOT, "apps", "web", "src", "api", "index.ts");

/** The default timeout of axios in the web app. */
const AXIOS_DEFAULT_MS = 30_000;

/** The calls that take minutes, and the timeout they need at least. */
const LONG_CALLS: { path: string; minimumMs: number }[] = [
  { path: "/ingest", minimumMs: 300_000 },
  { path: "/tailor", minimumMs: 120_000 },
  { path: "/tailor/bulk", minimumMs: 300_000 },
  { path: "/apply/bulk", minimumMs: 120_000 },
];

function nginxSeconds(directive: string): number {
  const conf = readFileSync(NGINX_CONF, "utf8");
  const match = conf.match(new RegExp(`${directive}\\s+(\\d+)s;`));
  if (!match) throw new Error(`the nginx config has no ${directive}`);
  return Number(match[1]);
}

describe("the timeouts in front of the API", () => {
  it("lets nginx wait longer than axios gives up", () => {
    const read = nginxSeconds("proxy_read_timeout");
    const send = nginxSeconds("proxy_send_timeout");
    expect(read).toBeGreaterThanOrEqual(600);
    expect(send).toBeGreaterThanOrEqual(600);
    // The browser gives up first, so nginx never has to answer a 504.
    expect(read * 1000).toBeGreaterThan(AXIOS_DEFAULT_MS);
  });

  it("gives every long call a timeout of its own", () => {
    const source = readFileSync(WEB_API, "utf8");
    for (const call of LONG_CALLS) {
      const start = source.indexOf(`'${call.path}'`);
      expect(start, `${call.path} is not called by the web api client`).toBeGreaterThan(-1);
      // The call and the options that follow it.
      const block = source.slice(start, start + 200);
      const match = block.match(/timeout:\s*([\d_]+)/);
      expect(match, `${call.path} has no timeout of its own`).not.toBeNull();
      const ms = Number(match![1]!.replace(/_/g, ""));
      expect(ms, `${call.path} times out too early`).toBeGreaterThanOrEqual(call.minimumMs);
    }
  });
});
