/**
 * PII encryption at the storage boundary (NFR-5).
 *
 * The CV payloads are PII, so they are encrypted before they are stored and
 * decrypted when they are read. The key comes from the key file, so it
 * survives a restart and can be backed up with the rest of the deployment.
 */
import {
  decryptPii,
  encryptPii,
  isEncryptedPayload,
  resolveKey,
} from "@jh/pii";
import type { PiiEnv } from "@jh/pii";

/** The key used for the storage of this process. */
let cachedKey: { key: Buffer | null; source: "file" | "env" | "none" } | null = null;

/** Loads the key once per process. */
async function key(): Promise<Buffer | null> {
  if (!cachedKey) cachedKey = await resolveKey();
  return cachedKey.key;
}

/** The key source, for the CLI and the API. */
export async function piiKeySource(): Promise<"file" | "env" | "none"> {
  return (await resolveKey()).source;
}

/** Encodes a payload for storage: plaintext when encryption is off. */
export async function encodePiiPayload(value: unknown): Promise<unknown> {
  const envelope = encryptPii(value, await key());
  return envelope ?? value;
}

/** Decodes a stored payload, decrypting it when it is an envelope. */
export async function decodePiiPayload(stored: unknown): Promise<unknown> {
  if (isEncryptedPayload(stored)) return decryptPii(stored as string, await key());
  if (typeof stored === "string") {
    try {
      return JSON.parse(stored);
    } catch {
      return stored;
    }
  }
  return stored;
}

/**
 * Encodes a payload with an explicit key.
 *
 * The rotation path needs to write every row with the new key, before that key
 * replaces the old one in the key file.
 */
export function encodePiiPayloadWith(value: unknown, key: Buffer): unknown {
  return encryptPii(value, key) ?? value;
}

/** Encodes a plain text value (a CV bullet) for storage. */
export async function encodePiiText(value: string): Promise<string> {
  const envelope = encryptPii(value, await key());
  return envelope ?? value;
}

/** Encodes a plain text value with an explicit key. */
export function encodePiiTextWith(value: string, key: Buffer): string {
  return encryptPii(value, key) ?? value;
}

/** Decodes a stored text value, decrypting it when it is an envelope. */
export async function decodePiiText(stored: unknown): Promise<string> {
  if (isEncryptedPayload(stored)) return String(decryptPii(stored as string, await key()));
  return typeof stored === "string" ? stored : String(stored ?? "");
}

export type { PiiEnv };
