/**
 * Encryption of PII at rest (NFR-5).
 *
 * The CV is PII: the master CV, the atomic facts, the tailored variants and
 * the LLM cache all contain content that identifies a person. This module
 * encrypts those payloads with AES-256-GCM before they are written to the
 * database.
 *
 * Rules:
 * - Encryption is opt-in: without a key the payloads are stored as they are
 *   today (so a fresh checkout keeps working).
 * - The key comes from a file, never from the environment alone. A key that
 *   only lives in a shell variable is lost with the shell, and encrypted rows
 *   become unreadable. `PII_KEY_FILE` points at the file; the environment
 *   variable may hold the same value, but the file is the source of truth.
 * - The envelope is self-describing (`v1.<iv>.<tag>.<ciphertext>`), so the
 *   algorithm can change later without breaking old rows.
 * - A wrong or missing key fails loudly instead of returning garbage.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const PREFIX = "v1";
const KEY_BYTES = 32;

/**
 * Raised when an encrypted payload cannot be read: the key file is missing,
 * unreadable, or does not match the key the rows were written with.
 *
 * It is a dedicated error so the API can tell the user what to do instead of
 * answering with a generic failure.
 */
export class PiiKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PiiKeyError";
  }
}

/** The file the encryption key is read from. */
export const DEFAULT_KEY_FILE = "var/pii-key";

/** The environment variables the key may come from. */
export interface PiiEnv {
  PII_KEY_FILE?: string | undefined;
  PII_ENCRYPTION_KEY?: string | undefined;
  [key: string]: string | undefined;
}

/** The path of the key file for the given environment. */
export function keyFilePath(env: PiiEnv = process.env): string {
  return env.PII_KEY_FILE?.trim() || DEFAULT_KEY_FILE;
}

/**
 * The key material: 32 bytes, as 64 hex characters or base64.
 */
function parseKey(raw: string): Buffer {
  const text = raw.trim();
  if (/^[0-9a-f]{64}$/i.test(text)) return Buffer.from(text, "hex");

  try {
    const decoded = Buffer.from(text, "base64");
    if (decoded.length === KEY_BYTES) return decoded;
  } catch {
    // fall through to the error below
  }

  throw new PiiKeyError(
    "The PII key must be 32 bytes, as 64 hex characters or base64.",
  );
}

/**
 * Reads the key from the key file.
 *
 * The file is the source of truth: a key that only exists in the environment
 * is gone as soon as the shell is, which makes every encrypted row
 * unreadable.
 */
export async function readKeyFile(path: string): Promise<Buffer | null> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch {
    return null;
  }
  const text = raw.trim();
  if (!text) return null;
  return parseKey(text);
}

/**
 * The key for the given environment.
 *
 * The key file wins, so a stale environment variable cannot silently
 * override the key the rows were written with. The environment is only used
 * when no key file exists, which keeps a fresh checkout working.
 */
export async function resolveKey(
  env: PiiEnv = process.env,
): Promise<{ key: Buffer | null; source: "file" | "env" | "none" }> {
  const fromFile = await readKeyFile(keyFilePath(env));
  if (fromFile) return { key: fromFile, source: "file" };

  const raw = env.PII_ENCRYPTION_KEY?.trim();
  if (raw) return { key: parseKey(raw), source: "env" };

  return { key: null, source: "none" };
}

/** A key for a new deployment, as 64 hex characters. */
export function generateKey(): string {
  return randomBytes(KEY_BYTES).toString("hex");
}

/** A key for a new deployment, as raw bytes. */
export function generateKeyBytes(): Buffer {
  return randomBytes(KEY_BYTES);
}

/**
 * Writes the key to the key file.
 *
 * The file is created with owner-only permissions: the key decrypts the
 * personal data of the user.
 */
export async function writeKeyFile(path: string, key: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${key.trim()}\n`, { mode: 0o600 });
}

/** True when payloads must be encrypted before they are stored. */
export async function isPiiEnabled(env: PiiEnv = process.env): Promise<boolean> {
  return (await resolveKey(env)).key !== null;
}

/** Encrypts a JSON-serialisable value into a self-describing envelope. */
export function encryptPii(
  value: unknown,
  key: Buffer | null,
): string | null {
  if (!key) return null;

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const plaintext = Buffer.from(JSON.stringify(value ?? null), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [
    PREFIX,
    iv.toString("base64"),
    tag.toString("base64"),
    encrypted.toString("base64"),
  ].join(".");
}

/** Decrypts an envelope produced by {@link encryptPii}. */
export function decryptPii(envelope: string, key: Buffer | null): unknown {
  if (!key) {
    throw new PiiKeyError(
      "This payload is encrypted but no PII key is available. " +
        "Point PII_KEY_FILE at the key file the rows were written with.",
    );
  }

  const parts = envelope.split(".");
  if (parts.length !== 4 || parts[0] !== PREFIX) {
    throw new PiiKeyError("Unsupported encrypted payload format.");
  }

  try {
    const iv = Buffer.from(parts[1]!, "base64");
    const tag = Buffer.from(parts[2]!, "base64");
    const encrypted = Buffer.from(parts[3]!, "base64");
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return JSON.parse(decrypted.toString("utf8"));
  } catch {
    throw new PiiKeyError(
      "Could not decrypt the payload: the PII key does not match the one the rows " +
        "were written with, or the data is corrupted.",
    );
  }
}

/** True when the stored value looks like an encrypted envelope. */
export function isEncryptedPayload(value: unknown): boolean {
  return typeof value === "string" && value.startsWith(`${PREFIX}.`) && value.split(".").length === 4;
}
