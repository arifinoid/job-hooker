import { createHash, timingSafeEqual } from "node:crypto";

export interface RateLimitOptions {
  max: number;
  windowMs: number;
  now?: () => number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfter: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

export function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function parseCorsOrigins(raw: string | undefined): string[] {
  return [
    ...new Set(
      (raw ?? "")
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean)
    ),
  ];
}

export function resolveCorsOrigin(
  origin: string | undefined,
  allowedOrigins: string[]
): string | undefined {
  if (!origin) return undefined;
  return allowedOrigins.includes(origin) ? origin : undefined;
}

export function extractApiToken(
  authorization: string | undefined,
  xApiToken: string | undefined
): string | null {
  if (xApiToken?.trim()) return xApiToken.trim();
  const match = authorization?.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

export function tokenMatches(expected: string, supplied: string | null): boolean {
  if (!supplied) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(expected), digest(supplied));
}

export function isLoopbackAddress(address: string | undefined): boolean {
  const value = address?.trim().toLowerCase();
  if (!value) return false;
  if (value === "::1" || value === "0:0:0:0:0:0:0:1" || value === "::ffff:7f00:1") return true;
  const ipv4 = value.startsWith("::ffff:") ? value.slice(7) : value;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(ipv4);
}

export function isPiiReadPath(path: string): boolean {
  return (
    /^\/api\/cv(?:\/|$)/.test(path) ||
    /^\/api\/applications(?:\/|$)/.test(path) ||
    /^\/api\/apply\/[^/]+/.test(path) ||
    /^\/api\/variants\/[^/]+/.test(path) ||
    path === "/api/answers" ||
    path === "/api/settings" ||
    path === "/api/privacy/export"
  );
}

export function sanitizeUploadFilename(name: string): string {
  const base = name.split(/[\\/]/).pop()?.trim() || "cv";
  const cleaned = base
    .replace(/[^\p{L}\p{N}._ ()-]+/gu, "_")
    .replace(/\s+/g, " ")
    .slice(0, 128)
    .trim();
  return cleaned || "cv";
}

export function rateLimitKey(headers: Headers): string {
  const realIp = headers.get("x-real-ip")?.trim();
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return realIp || forwarded || "unknown";
}

export function createRateLimiter(
  options: RateLimitOptions
): (key: string) => RateLimitResult {
  const buckets = new Map<string, Bucket>();
  const now = options.now ?? Date.now;

  return (key: string): RateLimitResult => {
    const current = now();

    // Proactive cleanup: evict expired buckets once the map grows past the
    // cap so it cannot grow unbounded. The cap only catches bursts of unique
    // IPs whose buckets expire within the same window; with the sweep, the
    // map otherwise only holds live keys.
    if (buckets.size > 10_000) {
      for (const [bucketKey, bucket] of buckets) {
        if (bucket.resetAt <= current) buckets.delete(bucketKey);
      }
    }

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= current) {
      bucket = { count: 0, resetAt: current + options.windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const allowed = bucket.count <= options.max;

    return {
      allowed,
      limit: options.max,
      remaining: Math.max(0, options.max - bucket.count),
      resetAt: bucket.resetAt,
      retryAfter: Math.max(1, Math.ceil((bucket.resetAt - current) / 1000)),
    };
  };
}
