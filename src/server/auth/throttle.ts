/**
 * Rate limiting and temporary lockout for the unauthenticated auth surface.
 *
 * Every attempt is counted per account (a hash of the normalised email) and per
 * IP, so neither a single address nor a single client can grind passwords or
 * codes. The counter resets when the window elapses; once the limit is passed
 * the key is locked, and each further failure doubles the next lock.
 *
 * Counters are keyed by SHA-256 hashes, never by the address itself, and the
 * table holds no tenant data, so it is the one place outside RLS.
 *
 * `recordSecurityEvent` is the audit trail for events that happen before a
 * tenant exists (a failed login has no business to attach an audit row to).
 */

import type { Db } from "../db";
import { TooManyRequestsError } from "../errors";
import { hashToken, normalizeEmail } from "./tokens";

export type ThrottleAction =
  | "login"
  | "totp"
  | "signup"
  | "password_reset"
  | "verify_resend"
  /** The separate admin app; its counters live in the same table. */
  | "admin_login";

type Rule = {
  /** Failures (or attempts) inside the window before a lock begins. */
  limit: number;
  windowSeconds: number;
  /** First lock; each further failure doubles it. */
  baseLockSeconds: number;
  maxLockSeconds: number;
};

export const THROTTLE_RULES: Readonly<Record<ThrottleAction, Rule>> = {
  login: { limit: 5, windowSeconds: 15 * 60, baseLockSeconds: 30, maxLockSeconds: 15 * 60 },
  totp: { limit: 5, windowSeconds: 15 * 60, baseLockSeconds: 30, maxLockSeconds: 15 * 60 },
  signup: { limit: 10, windowSeconds: 60 * 60, baseLockSeconds: 5 * 60, maxLockSeconds: 60 * 60 },
  password_reset: { limit: 3, windowSeconds: 15 * 60, baseLockSeconds: 60, maxLockSeconds: 60 * 60 },
  verify_resend: { limit: 3, windowSeconds: 15 * 60, baseLockSeconds: 60, maxLockSeconds: 60 * 60 },
  admin_login: { limit: 5, windowSeconds: 15 * 60, baseLockSeconds: 30, maxLockSeconds: 15 * 60 },
};

export type ThrottleIdentifier = { email?: string | null; ip?: string | null };

type Key = { hash: string; kind: "account" | "ip" };

/** Only a plausible address goes into an `inet` column; anything else is dropped. */
export function safeIp(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  if (!/^[0-9a-fA-F:.]{2,45}$/.test(trimmed)) return null;
  return trimmed;
}

function keysFor(action: ThrottleAction, identifier: ThrottleIdentifier): Key[] {
  const keys: Key[] = [];
  const email = identifier.email ? normalizeEmail(identifier.email) : "";
  if (email) keys.push({ kind: "account", hash: hashToken(`throttle:${action}:account:${email}`) });
  const ip = safeIp(identifier.ip);
  if (ip) keys.push({ kind: "ip", hash: hashToken(`throttle:${action}:ip:${ip}`) });
  return keys;
}

/** Throw 429 if any of the given actions is currently locked for this caller. */
export async function guard(
  db: Db,
  actions: ThrottleAction | ThrottleAction[],
  identifier: ThrottleIdentifier,
): Promise<void> {
  const list = Array.isArray(actions) ? actions : [actions];
  const hashes = list.flatMap((action) => keysFor(action, identifier).map((key) => key.hash));
  if (hashes.length === 0) return;

  const rows = await db.query<{ locked_until: Date | string | null }>(
    `select locked_until from auth_throttle
     where key_hash = any($1::text[]) and locked_until is not null and locked_until > now()`,
    [hashes],
  );
  if (rows.length === 0) return;

  const waitSeconds = Math.max(
    ...rows.map((row) =>
      Math.max(1, Math.ceil((new Date(row.locked_until as string).getTime() - Date.now()) / 1000)),
    ),
  );
  throw new TooManyRequestsError(
    waitSeconds,
    `Too many attempts. Try again in ${waitSeconds < 90 ? `${waitSeconds} seconds` : `${Math.ceil(waitSeconds / 60)} minutes`}.`,
  );
}

/** Count one failed attempt (or, for signup/reset, one attempt) against every key. */
export async function registerFailure(
  db: Db,
  action: ThrottleAction,
  identifier: ThrottleIdentifier,
): Promise<{ failures: number; lockedUntil: Date | null }> {
  const rule = THROTTLE_RULES[action];
  const keys = keysFor(action, identifier);
  if (keys.length === 0) return { failures: 0, lockedUntil: null };

  return db.transaction(async (tx) => {
    let failures = 0;
    let lockedUntil: Date | null = null;

    for (const key of keys) {
      const rows = await tx.query<{ failures: number }>(
        `insert into auth_throttle (key_hash, action, kind, failures, window_started_at, last_failure_at)
         values ($1, $2, $3, 1, now(), now())
         on conflict (key_hash) do update set
           failures = case
             when auth_throttle.window_started_at < now() - make_interval(secs => $4::int) then 1
             else auth_throttle.failures + 1
           end,
           window_started_at = case
             when auth_throttle.window_started_at < now() - make_interval(secs => $4::int) then now()
             else auth_throttle.window_started_at
           end,
           last_failure_at = now()
         returning failures`,
        [key.hash, action, key.kind, rule.windowSeconds],
      );

      const count = Number(rows[0]?.failures ?? 0);
      failures = Math.max(failures, count);

      if (count >= rule.limit) {
        const seconds = Math.min(rule.maxLockSeconds, rule.baseLockSeconds * 2 ** (count - rule.limit));
        const until = new Date(Date.now() + seconds * 1000);
        await tx.query(`update auth_throttle set locked_until = $2 where key_hash = $1`, [key.hash, until]);
        if (!lockedUntil || until > lockedUntil) lockedUntil = until;
      }
    }

    // Keep the table from growing without bound under a guessing attack.
    await tx.query(
      `delete from auth_throttle where key_hash in (
         select key_hash from auth_throttle
         where last_failure_at < now() - interval '30 days'
         limit 100
       )`,
    );

    return { failures, lockedUntil };
  });
}

/** A successful sign-in wipes the slate for these actions. */
export async function clearFailures(
  db: Db,
  actions: ThrottleAction | ThrottleAction[],
  identifier: ThrottleIdentifier,
): Promise<void> {
  const list = Array.isArray(actions) ? actions : [actions];
  const hashes = list.flatMap((action) => keysFor(action, identifier).map((key) => key.hash));
  if (hashes.length === 0) return;
  await db.query(`delete from auth_throttle where key_hash = any($1::text[])`, [hashes]);
}

export type SecurityEventInput = {
  userId?: string | null;
  email?: string | null;
  action: string;
  ip?: string | null;
  detail?: Record<string, unknown>;
};

/**
 * Append to the auth audit trail. A failure here must never replace the answer
 * the caller was about to give, so it is swallowed and logged without values.
 */
export async function recordSecurityEvent(db: Db, input: SecurityEventInput): Promise<void> {
  const emailHash = input.email ? hashToken(`email:${normalizeEmail(input.email)}`) : null;
  try {
    await db.query(
      `insert into security_events (user_id, action, email_hash, ip, detail)
       values ($1, $2, $3, $4, $5)`,
      [
        input.userId ?? null,
        input.action,
        emailHash,
        safeIp(input.ip),
        input.detail ? JSON.stringify(input.detail) : null,
      ],
    );
  } catch {
    console.error(`security event not recorded: ${input.action}`);
  }
}
