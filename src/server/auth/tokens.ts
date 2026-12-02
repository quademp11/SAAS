import { createHash, randomBytes, randomUUID } from "node:crypto";

/** 256 bits of randomness, URL-safe. Sent once; only the hash is stored. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newId(): string {
  return randomUUID();
}

/** Normalise an email for storage and lookup. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function emailProblem(email: string): string | null {
  const value = normalizeEmail(email);
  if (value.length < 3 || value.length > 254) return "Enter a valid email address";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) return "Enter a valid email address";
  return null;
}
