/**
 * HTTP layer. Sumber kebenaran: docs/02-tech-spec.md §5.
 *
 * Kenapa ada 3 mode: probe §6.2 membuktikan Bayt/Indeed MEMBLOKIR berdasarkan
 * TLS fingerprint. `fetch` biasa (dan curl lama) mendapat 403 selamanya,
 * sedangkan curl-impersonate dengan profil browser modern mendapat 200.
 * Jadi impersonasi bukan optimisasi — itu syarat agar connector Tier-2 hidup.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

export type FetchMode = "plain" | "impersonate" | "browser";

/**
 * HANYA profil yang sudah diverifikasi lolos Cloudflare (probe 2026-10-07).
 * JANGAN tambahkan chrome99..chrome116 atau edge99/101: semuanya 403.
 */
export type ImpersonateProfile =
  | "chrome119"
  | "chrome120"
  | "chrome123"
  | "chrome124"
  | "ff117"
  | "safari17_0";

export const VERIFIED_PROFILES: readonly ImpersonateProfile[] = [
  "chrome119",
  "chrome120",
  "chrome123",
  "chrome124",
  "ff117",
  "safari17_0",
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
 * Dilempar bila sumber membalas sukses tapi tanpa data (atau 403).
 * Ini yang mencegah jebakan §6.3: SmartRecruiters mengembalikan HTTP 200
 * dengan `totalFound: 0` untuk token yang salah. Status code TIDAK bisa dipercaya.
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
      "CURL_IMPERSONATE_DIR tidak diset. Connector Tier-2 (bayt/indeed) tidak bisa jalan.\n" +
        "Dapatkan dengan: nix build --no-link --print-out-paths nixpkgs#curl-impersonate",
    );
  }
  const bin = join(dir, `curl_${profile}`);
  if (!existsSync(bin)) throw new ConfigError(`Binary curl-impersonate tidak ditemukan: ${bin}`);
  return bin;
}

/** Dipanggil saat startup aplikasi: gagal keras, jangan gagal diam-diam. */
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

export function createFetcher(profile: ImpersonateProfile = "chrome124"): Fetcher {
  return {
    async fetch(req: FetchRequest): Promise<FetchResponse> {
      const mode = req.mode ?? "plain";
      if (mode === "browser") {
        throw new ConfigError(
          "FetchMode 'browser' belum diimplementasi. Butuh Chromium; lihat blocker di docs/01-prd.md §9.",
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

          // 403 = diblokir. Retry tidak menolong (fingerprint/IP), jadi gagalkan cepat
          // dengan pesan yang menunjuk penyebabnya — supaya tidak jadi teka-teki.
          if (res.status === 403) {
            throw new FetchError(
              `HTTP 403 (Cloudflare). Sumber ini butuh mode 'impersonate' dengan profil browser modern.`,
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
        : new FetchError(`gagal setelah ${maxAttempts} percobaan`, 0, req.url, mode);
    },
  };
}

export function parseJson<T>(res: FetchResponse, source: string): T {
  try {
    return JSON.parse(res.body) as T;
  } catch {
    throw new DegradedSourceError(
      source,
      `Respons bukan JSON (status ${res.status}, ${res.body.length} byte). ` +
        `Kemungkinan diblokir atau endpoint berubah.`,
    );
  }
}
