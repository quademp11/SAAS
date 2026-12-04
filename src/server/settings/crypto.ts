/**
 * Secret encryption for platform settings.
 *
 * AES-256-GCM with a fresh IV per value. The key is read from the host's
 * environment (`SETTINGS_ENCRYPTION_KEY`) and never stored in the database, in
 * a row, in an error message or in a log line. The previous key
 * (`SETTINGS_ENCRYPTION_KEY_PREVIOUS`) exists so a rotation can decrypt what the
 * old key wrote while everything is rewritten.
 *
 * Stored form: `v1.<key-id>.<iv>.<ciphertext>.<tag>`, base64url. The key id is a
 * truncated hash of the key, so a payload says which key wrote it without
 * revealing anything usable. Each ciphertext is bound to its setting name as
 * additional authenticated data, so moving a value to another key fails to
 * decrypt instead of silently succeeding.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export const ENCRYPTION_KEY_ENV = "SETTINGS_ENCRYPTION_KEY";
export const PREVIOUS_KEY_ENV = "SETTINGS_ENCRYPTION_KEY_PREVIOUS";

export class SettingsKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettingsKeyError";
  }
}

export type EncryptionKey = { id: string; key: Buffer };
export type KeyRing = { current: EncryptionKey; previous?: EncryptionKey };

/** Short, non-reversible label for a key. Safe to log; useless without the key. */
export function keyId(key: Buffer): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 12);
}

function parseKey(raw: string | undefined, name: string): Buffer | null {
  const value = raw?.trim();
  if (!value) return null;
  // Base64, not hex: 32 bytes is 44 characters including padding.
  const bytes = Buffer.from(value, "base64");
  if (bytes.length !== 32 || bytes.toString("base64").replace(/=+$/, "") !== value.replace(/=+$/, "")) {
    throw new SettingsKeyError(
      `${name} must be 32 bytes encoded as base64 (generate one with \`bun run settings:keygen\`), and it is not`,
    );
  }
  return bytes;
}

/**
 * The configured key ring, or null when no key is set. Throws only for a key
 * that is present but malformed, because that is an operator mistake worth
 * stopping for — a missing key is a supported state in development.
 */
export function keyRing(env: Record<string, string | undefined> = process.env): KeyRing | null {
  const current = parseKey(env[ENCRYPTION_KEY_ENV], ENCRYPTION_KEY_ENV);
  if (!current) return null;
  const previous = parseKey(env[PREVIOUS_KEY_ENV], PREVIOUS_KEY_ENV);
  const ring: KeyRing = { current: { id: keyId(current), key: current } };
  if (previous) ring.previous = { id: keyId(previous), key: previous };
  return ring;
}

/** Problems that must stop a production start. Empty means usable. */
export function keyRingProblems(env: Record<string, string | undefined> = process.env): string[] {
  try {
    if (keyRing(env)) return [];
    return env.NODE_ENV === "production"
      ? [`${ENCRYPTION_KEY_ENV} is required in production to store and read secrets`]
      : [];
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
}

function aad(settingKey: string): Buffer {
  return Buffer.from(`platform-setting:${settingKey}`, "utf8");
}

export function encryptSecret(plaintext: string, ring: KeyRing, settingKey: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", ring.current.key, iv);
  cipher.setAAD(aad(settingKey));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", ring.current.id, iv.toString("base64url"), ciphertext.toString("base64url"), tag.toString("base64url")].join(
    ".",
  );
}

function keyFor(ring: KeyRing, id: string): EncryptionKey | null {
  if (ring.current.id === id) return ring.current;
  if (ring.previous?.id === id) return ring.previous;
  return null;
}

/**
 * Decrypt one stored value. The error text names the key that is missing and
 * the setting, never the payload — a ciphertext in a log is still a ciphertext,
 * but a habit of echoing stored values is how plaintext eventually leaks.
 */
export function decryptSecret(payload: string, ring: KeyRing, settingKey: string): string {
  const parts = payload.split(".");
  if (parts.length !== 5 || parts[0] !== "v1") {
    throw new SettingsKeyError(`${settingKey} is not in the stored secret format`);
  }
  const [, id, ivB64, ciphertextB64, tagB64] = parts;
  const key = keyFor(ring, id);
  if (!key) {
    throw new SettingsKeyError(
      `${settingKey} was encrypted with key ${id}, which is not the current or previous ${ENCRYPTION_KEY_ENV}`,
    );
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", key.key, Buffer.from(ivB64, "base64url"));
    decipher.setAAD(aad(settingKey));
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ciphertextB64, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new SettingsKeyError(
      `${settingKey} could not be decrypted with key ${id}; either the value or the key is wrong`,
    );
  }
}

/**
 * Re-encrypt with the current key, or return null when the value already uses
 * it. This is what rotation runs over every stored secret.
 */
export function reencryptSecret(payload: string, ring: KeyRing, settingKey: string): string | null {
  const parts = payload.split(".");
  if (parts.length === 5 && parts[0] === "v1" && parts[1] === ring.current.id) return null;
  return encryptSecret(decryptSecret(payload, ring, settingKey), ring, settingKey);
}

/** True when a value is encrypted with a key the ring does not hold. */
export function secretIsOrphaned(payload: string, ring: KeyRing): boolean {
  const parts = payload.split(".");
  return !(parts.length === 5 && parts[0] === "v1" && keyFor(ring, parts[1]));
}
