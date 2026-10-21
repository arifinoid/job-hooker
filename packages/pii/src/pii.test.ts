import { describe, expect, it } from "bun:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decryptPii,
  encryptPii,
  generateKey,
  isEncryptedPayload,
  keyFilePath,
  readKeyFile,
  resolveKey,
  writeKeyFile,
} from "./index.ts";

const KEY_HEX = "a".repeat(64);

describe("pii key file", () => {
  it("reads a 32 byte hex key from the file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pii-"));
    const path = join(dir, "key");
    await writeFile(path, `${KEY_HEX}\n`);
    const key = await readKeyFile(path);
    expect(key?.length).toBe(32);
  });

  it("returns null when the key file does not exist", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pii-"));
    expect(await readKeyFile(join(dir, "missing"))).toBeNull();
  });

  it("writes the key with owner-only permissions", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pii-"));
    const path = join(dir, "key");
    await writeKeyFile(path, KEY_HEX);
    const raw = await readFile(path, "utf8");
    expect(raw.trim()).toBe(KEY_HEX);
    const mode = (await import("node:fs")).statSync(path).mode & 0o777;
    expect(mode).toBe(0o600);
  });

  it("rejects a key with the wrong length", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pii-"));
    const path = join(dir, "key");
    await writeFile(path, "too-short");
    await expect(readKeyFile(path)).rejects.toThrow(/32 bytes/);
  });

  it("prefers the key file over the environment", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pii-"));
    const path = join(dir, "key");
    await writeKeyFile(path, KEY_HEX);
    const resolved = await resolveKey({
      PII_KEY_FILE: path,
      PII_ENCRYPTION_KEY: "b".repeat(64),
    });
    expect(resolved.source).toBe("file");
    expect(resolved.key?.toString("hex")).toBe(KEY_HEX);
  });

  it("falls back to the environment when there is no key file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pii-"));
    const resolved = await resolveKey({
      PII_KEY_FILE: join(dir, "missing"),
      PII_ENCRYPTION_KEY: KEY_HEX,
    });
    expect(resolved.source).toBe("env");
    expect(resolved.key?.length).toBe(32);
  });

  it("reports no key when there is none", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pii-"));
    const resolved = await resolveKey({ PII_KEY_FILE: join(dir, "missing") });
    expect(resolved.source).toBe("none");
    expect(resolved.key).toBeNull();
  });

  it("defaults to a key file under var/", () => {
    expect(keyFilePath({})).toBe("var/pii-key");
  });

  it("generates a usable key", () => {
    const key = generateKey();
    expect(key).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("encrypt and decrypt", () => {
  it("round-trips a value", () => {
    const key = Buffer.from(KEY_HEX, "hex");
    const payload = { contact: { name: "Rohmad Arifin" }, skills: ["TypeScript"] };
    const envelope = encryptPii(payload, key)!;
    expect(isEncryptedPayload(envelope)).toBe(true);
    expect(envelope).not.toContain("Rohmad");
    expect(decryptPii(envelope, key)).toEqual(payload);
  });

  it("returns null without a key (encryption is opt-in)", () => {
    expect(encryptPii({ a: 1 }, null)).toBeNull();
  });

  it("uses a fresh IV for every payload", () => {
    const key = Buffer.from(KEY_HEX, "hex");
    const first = encryptPii({ a: 1 }, key)!;
    const second = encryptPii({ a: 1 }, key)!;
    expect(first).not.toBe(second);
    expect(decryptPii(first, key)).toEqual(decryptPii(second, key));
  });

  it("fails loudly with the wrong key", () => {
    const envelope = encryptPii({ secret: "value" }, Buffer.from(KEY_HEX, "hex"))!;
    expect(() => decryptPii(envelope, Buffer.from("b".repeat(64), "hex"))).toThrow(
      /does not match the one the rows were written with/i,
    );
  });

  it("fails loudly when the key is missing", () => {
    const envelope = encryptPii({ secret: "value" }, Buffer.from(KEY_HEX, "hex"))!;
    expect(() => decryptPii(envelope, null)).toThrow(/no PII key is available/i);
  });

  it("detects an encrypted payload", () => {
    const key = Buffer.from(KEY_HEX, "hex");
    expect(isEncryptedPayload(encryptPii({ a: 1 }, key))).toBe(true);
    expect(isEncryptedPayload("plain text")).toBe(false);
    expect(isEncryptedPayload({ a: 1 })).toBe(false);
  });
});
