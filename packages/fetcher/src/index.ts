/**
 * HTTP layer. Source of truth: docs/02-tech-spec.md §5.
 *
 * Why there are 3 modes: probe §6.2 proved Bayt/Indeed BLOCK based on the
 * TLS fingerprint. Plain `fetch` (and old curl) always gets 403, while
 * curl-impersonate with a modern browser profile gets 200.
 * So impersonation is not an optimization — it is a requirement for Tier-2 connectors to work.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

export type FetchMode = "plain" | "impersonate" | "browser";

/**
 * ONLY profiles verified to pass Cloudflare (probe 2026-10-07).
 * DO NOT add chrome99..chrome116 or edge99/101: they all return 403.
 * chrome119..chrome124 and modern firefox/safari fingerprints pass (probe §6.2).
 *
 * v0.6.1 only ships: chrome116, ff117, safari15_5 — `chrome124` needs
 * curl-impersonate >= 0.7. A missing binary is reported as a ConfigError, never
 * as a silent fallback, so connectors can rotate to another profile.
 */
export type ImpersonateProfile =
  | "chrome116"
  | "chrome124"
  | "ff117"
  | "safari15_5";

export const VERIFIED_PROFILES: readonly ImpersonateProfile[] = [
  "chrome116",
  "chrome124",
  "ff117",
  "safari15_5",
];

export interface FetchRequest {
  url: string;
  mode?: FetchMode;
  profile?: ImpersonateProfile;
  headers?: Record<string, string>;
  timeoutMs?: number;
  retries?: number;
}

export interface FetchResponse {
  status: number;
  url: string;
  body: string;
  mode: FetchMode;
  elapsedMs: number;
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

export class FetchError extends Error {
  override name = "FetchError";
  constructor(
    message: string,
    readonly status: number,
    readonly url: string,
    readonly mode: FetchMode,
  ) {
    super(message);
  }
}

/**
 * Thrown when a source replies successfully but without data (or with 403).
 * This is what prevents the §6.3 trap: SmartRecruiters returns HTTP 200
 * with `totalFound: 0` for a wrong token. The status code CANNOT be trusted.
 */
export class DegradedSourceError extends Error {
  override name = "DegradedSourceError";
  constructor(
    readonly source: string,
    message: string,
  ) {
    super(message);
  }
}

export function resolveImpersonateBin(profile: ImpersonateProfile): string {
  const dir = process.env.CURL_IMPERSONATE_DIR;
  if (!dir) {
    throw new ConfigError(
      "CURL_IMPERSONATE_DIR is not set. Tier-2 connectors (bayt/indeed) cannot run.\n" +
        "Get it with: nix build --no-link --print-out-paths nixpkgs#curl-impersonate",
    );
  }
  const bin = join(dir, `curl_${profile}`);
  if (!existsSync(bin)) throw new ConfigError(`curl-impersonate binary not found: ${bin}`);
  return bin;
}

/** Called at application startup: fail hard, do not fail silently. */
export function assertImpersonateAvailable(profiles: readonly ImpersonateProfile[] = VERIFIED_PROFILES): void {
  for (const p of profiles) resolveImpersonateBin(p);
}

export interface Fetcher {
  fetch(req: FetchRequest): Promise<FetchResponse>;
}

const RETRYABLE_STATUS: Record<number, true> = { 429: true, 500: true, 502: true, 503: true, 504: true };

async function plainFetch(req: FetchRequest, timeoutMs: number): Promise<FetchResponse> {
  const t0 = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(req.url, {
      signal: controller.signal,
      redirect: "follow",
      headers: { "user-agent": "Mozilla/5.0 (compatible; JobHooker/0.1)", ...req.headers },
    });
    return {
      status: res.status,
      url: res.url,
      body: await res.text(),
      mode: "plain",
      elapsedMs: Math.round(performance.now() - t0),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function impersonateFetch(req: FetchRequest, profile: ImpersonateProfile, timeoutMs: number): Promise<FetchResponse> {
  const bin = resolveImpersonateBin(profile);
  const t0 = performance.now();
  const args = [
    bin,
    "-sL",
    "--max-time", String(Math.ceil(timeoutMs / 1000)),
    "-w", "\n__JH_META__%{http_code}",
  ];
  for (const [k, v] of Object.entries(req.headers ?? {})) args.push("-H", `${k}: ${v}`);
  args.push(req.url);

  const proc = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });
  const stdout = await new Response(proc.stdout).text();
  const stderr = await new Response(proc.stderr).text();
  const exitCode = await proc.exited;

  if (exitCode !== 0 && stdout.length === 0) {
    throw new FetchError(`curl-impersonate exit ${exitCode}: ${stderr.slice(0, 300)}`, 0, req.url, "impersonate");
  }

  const marker = stdout.lastIndexOf("\n__JH_META__");
  const body = marker >= 0 ? stdout.slice(0, marker) : stdout;
  const status = marker >= 0 ? Number(stdout.slice(marker + 12)) : 0;

  return { status, url: req.url, body, mode: "impersonate", elapsedMs: Math.round(performance.now() - t0) };
}

export function createFetcher(profile: ImpersonateProfile = "chrome116"): Fetcher {
  return {
    async fetch(req: FetchRequest): Promise<FetchResponse> {
      const mode = req.mode ?? "plain";
      if (mode === "browser") {
        throw new ConfigError(
          "FetchMode 'browser' is not implemented yet. It needs Chromium; see the blocker in docs/01-prd.md §9.",
        );
      }
      const timeoutMs = req.timeoutMs ?? 20_000;
      const maxAttempts = (req.retries ?? 2) + 1;

      let lastError: unknown;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const res =
            mode === "impersonate"
              ? await impersonateFetch(req, req.profile ?? profile, timeoutMs)
              : await plainFetch(req, timeoutMs);

          // 403 = blocked. Retrying does not help (fingerprint/IP), so fail fast
          // with a message that points at the cause — so it is not guesswork.
          if (res.status === 403) {
            throw new FetchError(
              `HTTP 403 (Cloudflare). This source needs 'impersonate' mode with a modern browser profile.`,
              403, req.url, res.mode,
            );
          }
          if (RETRYABLE_STATUS[res.status] === true && attempt < maxAttempts) {
            await Bun.sleep(300 * 2 ** (attempt - 1));
            continue;
          }
          return res;
        } catch (err) {
          lastError = err;
          if (err instanceof FetchError && err.status === 403) throw err;
          if (attempt < maxAttempts) {
            await Bun.sleep(300 * 2 ** (attempt - 1));
            continue;
          }
        }
      }
      throw lastError instanceof Error
        ? lastError
        : new FetchError(`failed after ${maxAttempts} attempts`, 0, req.url, mode);
    },
  };
}

export function parseJson<T>(res: FetchResponse, source: string): T {
  try {
    return JSON.parse(res.body) as T;
  } catch {
    throw new DegradedSourceError(
      source,
      `Response is not JSON (status ${res.status}, ${res.body.length} bytes). ` +
        `Likely blocked or the endpoint changed.`,
    );
  }
}
