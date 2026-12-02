import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

/**
 * scrypt from node:crypto — no native module to build, and a memory-hard hash.
 * Format: scrypt$N=16384,r=8,p=1$<salt base64>$<key base64>.
 * Argon2id can replace this behind the same two functions once a vetted
 * prebuilt binding is chosen.
 */

const N = 16384;
const R = 8;
const P = 1;
const KEY_LENGTH = 64;
const MAX_MEM = 64 * 1024 * 1024;

function derive(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, KEY_LENGTH, { N: n, r, p, maxmem: MAX_MEM }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, N, R, P);
  return `scrypt$N=${N},r=${R},p=${P}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, params, saltValue, keyValue] = stored.split("$");
  if (scheme !== "scrypt" || !params || !saltValue || !keyValue) return false;

  const settings = Object.fromEntries(params.split(",").map((pair) => pair.split("=")));
  const n = Number(settings.N);
  const r = Number(settings.r);
  const p = Number(settings.p);
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false;

  const salt = Buffer.from(saltValue, "base64");
  const expected = Buffer.from(keyValue, "base64");
  const actual = await derive(password, salt, n, r, p);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export const MIN_PASSWORD_LENGTH = 10;

export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters`;
  }
  if (password.length > 200) return "That password is too long";
  return null;
}
