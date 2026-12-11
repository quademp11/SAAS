/**
 * A small in-process rate limiter for the signed-out invoice link.
 *
 * The token is unguessable, but a shared link can still be crawled or hammered.
 * A fixed window per (token hash, client address) keeps that cheap. There is no
 * database write on the read path: a leaked link must not be able to create
 * rows. With more than one app instance each instance counts separately, which
 * is acceptable for a document link (the goal is to stop loops, not to bill).
 */

import { createHash } from "node:crypto";

type Window = { count: number; resetAt: number };

const windows = new Map<string, Window>();
const MAX_KEYS = 10_000;

export type RateLimitResult = { ok: true } | { ok: false; retryAfterSeconds: number };

/** `key` should already be a hash; it never holds a token in clear. */
export function publicRateLimit(key: string, limit = 120, windowSeconds = 300): RateLimitResult {
  const now = Date.now();
  const window = windows.get(key);

  if (!window || window.resetAt <= now) {
    if (windows.size >= MAX_KEYS) {
      // Drop expired windows first; if none, the oldest entry.
      for (const [entryKey, entry] of windows) {
        if (entry.resetAt <= now) windows.delete(entryKey);
      }
      if (windows.size >= MAX_KEYS) {
        const oldest = windows.keys().next().value;
        if (oldest !== undefined) windows.delete(oldest);
      }
    }
    windows.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
    return { ok: true };
  }

  window.count += 1;
  if (window.count > limit) {
    return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((window.resetAt - now) / 1000)) };
  }
  return { ok: true };
}

/** The limiter key for one public token: a hash, never the token itself. */
export function publicTokenKey(token: string): string {
  return `public:${createHash("sha256").update(token).digest("hex")}`;
}

/** Tests use this so one case cannot affect the next. */
export function resetPublicRateLimit(): void {
  windows.clear();
}
