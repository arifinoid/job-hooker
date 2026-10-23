/**
 * Session cookies for the web UI.
 *
 * The API protects every mutating endpoint with `API_TOKEN`. A browser cannot
 * hold that token safely, so the UI exchanges it once for an HttpOnly session
 * cookie: the token is sent in the request body, never stored in JavaScript
 * and never returned by the API.
 *
 * The cookie is a signed payload (`userId.expiresAt.signature`) where the
 * signature is an HMAC over the payload. Signing key: `SESSION_SECRET` when
 * set, otherwise `API_TOKEN`.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE_NAME = "jh_session";
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface SessionPayload {
  userId: string;
  expiresAt: number;
}

function base64url(input: string): string {
  return Buffer.from(input, "utf8").toString("base64url");
}

function fromBase64url(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

function signingKey(env: Record<string, string | undefined> = process.env): string {
  return env.SESSION_SECRET?.trim() || env.API_TOKEN?.trim() || "";
}

function sign(payload: string, env: Record<string, string | undefined> = process.env): string {
  const key = signingKey(env);
  if (!key) throw new Error("SESSION_SECRET or API_TOKEN must be set to sign sessions");
  return createHmac("sha256", key).update(payload).digest("base64url");
}

/** Creates the signed cookie value for a user. */
export function createSessionCookie(
  userId: string,
  env: Record<string, string | undefined> = process.env,
  ttlSeconds: number = SESSION_TTL_SECONDS
): string {
  const payload: SessionPayload = {
    userId,
    expiresAt: Date.now() + ttlSeconds * 1000,
  };
  const encoded = base64url(JSON.stringify(payload));
  return `${encoded}.${sign(encoded, env)}`;
}

/** Verifies a cookie value; returns null when it is invalid or expired. */
export function verifySessionCookie(
  value: string | undefined,
  env: Record<string, string | undefined> = process.env
): SessionPayload | null {
  if (!value) return null;
  if (!signingKey(env)) return null;
  const separator = value.lastIndexOf(".");
  if (separator <= 0) return null;

  const encoded = value.slice(0, separator);
  const signature = value.slice(separator + 1);
  const expected = sign(encoded, env);

  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;

  try {
    const payload = JSON.parse(fromBase64url(encoded)) as SessionPayload;
    if (typeof payload.userId !== "string" || typeof payload.expiresAt !== "number") return null;
    if (payload.expiresAt < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

/** Builds the `Set-Cookie` header value. */
export function sessionCookieHeader(
  userId: string,
  env: Record<string, string | undefined> = process.env,
  secure: boolean = false
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${createSessionCookie(userId, env)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

/** Builds the `Set-Cookie` header value that clears the session. */
export function clearSessionCookieHeader(): string {
  return `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
}

/** Reads a cookie value from a raw `Cookie` header. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}
