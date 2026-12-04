/**
 * Auth service. Every function here is called by a route handler; the handler
 * never decides identity itself. Sessions are opaque tokens stored as SHA-256
 * hashes, so a database read cannot be replayed as a login.
 */

import type { Db, Tx } from "../db";
import { withUser } from "../db";
import { ConflictError, UnauthenticatedError, ValidationError } from "../errors";
import { hashPassword, passwordProblem, verifyPassword } from "./password";
import { newId, newToken, hashToken, normalizeEmail, emailProblem } from "./tokens";
import { generateTotpSecret, verifyTotp } from "./totp";
import { enqueue } from "../email/queue";
import { nameFromEmail } from "../email/render";
import { resetEmail, verificationEmail } from "../email/templates";
import { resolveBrand } from "../settings/resolve";
import {
  clearFailures,
  guard,
  recordSecurityEvent,
  registerFailure,
  type ThrottleAction,
} from "./throttle";

const SESSION_DAYS = 30;
const VERIFY_HOURS = 24;
const RESET_MINUTES = 30;

export type SessionUser = {
  id: string;
  email: string;
  emailVerified: boolean;
  totpEnabled: boolean;
};

type UserRow = {
  id: string;
  email: string;
  password_hash: string;
  email_verified_at: Date | string | null;
  totp_secret: string | null;
  totp_enabled_at: Date | string | null;
};

let dummyHashPromise: Promise<string> | null = null;

function dummyHash(): Promise<string> {
  dummyHashPromise ??= hashPassword("this-is-not-a-real-password");
  return dummyHashPromise;
}

function sessionExpiry(): Date {
  return new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
}

function toUser(row: UserRow): SessionUser {
  return {
    id: row.id,
    email: row.email,
    emailVerified: Boolean(row.email_verified_at),
    totpEnabled: Boolean(row.totp_enabled_at),
  };
}

async function insertEmailToken(
  tx: Tx,
  userId: string,
  purpose: "verify_email" | "reset_password",
  ttlMs: number,
): Promise<string> {
  const token = newToken();
  await tx.query(
    `insert into email_tokens (user_id, purpose, token_hash, expires_at)
     values ($1, $2, $3, $4)`,
    [userId, purpose, hashToken(token), new Date(Date.now() + ttlMs)],
  );
  return token;
}

/* ------------------------------------------------------------------ signup */

export async function signup(
  db: Db,
  input: { email: string; password: string; ip?: string | null },
): Promise<{ userId: string; verificationToken: string }> {
  const identifier = { ip: input.ip ?? null };
  // The From address, support address and app URL are platform settings now.
  const brandView = await resolveBrand({ db });
  await guard(db, "signup", identifier);
  // Count every signup attempt from this address, not just the failed ones.
  await registerFailure(db, "signup", identifier);

  const emailProblemValue = emailProblem(input.email);
  if (emailProblemValue) throw new ValidationError(emailProblemValue);
  const passwordProblemValue = passwordProblem(input.password);
  if (passwordProblemValue) throw new ValidationError(passwordProblemValue);

  const email = normalizeEmail(input.email);
  const userId = newId();
  const passwordHash = await hashPassword(input.password);

  try {
    return await withUser(db, userId, async (tx) => {
      await tx.query(
        `insert into users (id, email, password_hash) values ($1, $2, $3)`,
        [userId, email, passwordHash],
      );
      const verificationToken = await insertEmailToken(tx, userId, "verify_email", VERIFY_HOURS * 3600 * 1000);
      // Same transaction as the insert above: a rolled-back signup queues no email.
      await enqueue(tx, { to: email, ...verificationEmail(verificationToken, nameFromEmail(email), brandView) });
      return { userId, verificationToken };
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError("An account with that email already exists");
    }
    throw error;
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505";
}

/* ------------------------------------------------------------------- login */

type LoginInput = {
  email: string;
  password: string;
  totp?: string;
  ip?: string | null;
  userAgent?: string | null;
};

type LoginOutcome =
  | { ok: true; token: string; expiresAt: Date; user: SessionUser }
  | { ok: false; reason: "credentials" | "totp" | "recovery"; message: string };

/**
 * The password and code check, with no throttling: it returns an outcome rather
 * than throwing so the caller can count a failure and answer the same way for a
 * known and an unknown address.
 */
async function attemptLogin(db: Db, email: string, input: LoginInput): Promise<LoginOutcome> {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('app.login_email', $1, true)", [email]);

    const users = await tx.query<UserRow>(
      `select id, email, password_hash, email_verified_at, totp_secret, totp_enabled_at
       from users where lower(email) = lower($1)`,
      [email],
    );
    const user = users[0];

    if (!user) {
      // Burn comparable time so a missing account is not distinguishable.
      await verifyPassword(input.password, await dummyHash());
      return { ok: false, reason: "credentials", message: "Email or password is incorrect" };
    }
    if (!(await verifyPassword(input.password, user.password_hash))) {
      return { ok: false, reason: "credentials", message: "Email or password is incorrect" };
    }

      await tx.query("select set_config('app.user_id', $1, true)", [user.id]);

    if (user.totp_enabled_at && user.totp_secret) {
      const code = (input.totp ?? "").trim();
      if (code) {
        if (verifyTotp(user.totp_secret, code)) {
          // valid TOTP: do not consume any recovery code
        } else if (await consumeRecoveryCode(tx, user.id, code)) {
          // valid recovery code: consumed, so it cannot be reused
        } else {
          return { ok: false, reason: "totp", message: "That authenticator code is not valid" };
        }
      } else {
        return { ok: false, reason: "totp", message: "Enter the 6-digit code from your authenticator app" };
      }
    }

    const token = newToken();
    const expiresAt = sessionExpiry();
    await tx.query(
      `insert into sessions (user_id, token_hash, expires_at, ip, user_agent)
       values ($1, $2, $3, $4, $5)`,
      [user.id, hashToken(token), expiresAt, input.ip ?? null, input.userAgent ?? null],
    );

    return { ok: true, token, expiresAt, user: toUser(user) };
  });
}

/** Mark one unused recovery code as used, atomically. Returns true only on a match. */
async function consumeRecoveryCode(tx: Tx, userId: string, code: string): Promise<boolean> {
  const found = await tx.query<{ id: string }>(
    `update recovery_codes
     set used_at = now()
     where user_id = $1 and code_hash = $2 and used_at is null
     returning id`,
    [userId, hashToken(code)],
  );
  return found.length > 0;
}

export async function login(
  db: Db,
  input: LoginInput,
): Promise<{ token: string; expiresAt: Date; user: SessionUser }> {
  const email = normalizeEmail(input.email);
  const identifier = { email, ip: input.ip ?? null };

  // Throttle before any work: a locked key gets the same answer whether or not
  // the address is real.
  await guard(db, ["login", "totp"], identifier);

  const outcome = await attemptLogin(db, email, input);

  if (!outcome.ok) {
    const action: ThrottleAction = outcome.reason === "totp" ? "totp" : "login";
    const lock = await registerFailure(db, action, identifier);
    await recordSecurityEvent(db, {
      action: outcome.reason === "totp" ? "auth.totp_failed" : "auth.login_failed",
      email,
      ip: input.ip ?? null,
      ...(lock.lockedUntil ? { detail: { lockedUntil: lock.lockedUntil.toISOString() } } : {}),
    });
    throw new UnauthenticatedError(outcome.message);
  }

  await clearFailures(db, ["login", "totp"], identifier);
  await recordSecurityEvent(db, {
    userId: outcome.user.id,
    action: "auth.login",
    email,
    ip: input.ip ?? null,
  });

  return { token: outcome.token, expiresAt: outcome.expiresAt, user: outcome.user };
}

/* ---------------------------------------------------------------- sessions */

export async function sessionFromToken(
  db: Db,
  token: string,
): Promise<{ user: SessionUser; sessionId: string } | null> {
  if (!token) return null;

  return db.transaction(async (tx) => {
    await tx.query("select set_config('app.session_token_hash', $1, true)", [hashToken(token)]);

    const sessions = await tx.query<{
      id: string;
      user_id: string;
      expires_at: Date | string;
      revoked_at: Date | string | null;
    }>(`select id, user_id, expires_at, revoked_at from sessions where token_hash = $1`, [hashToken(token)]);

    const session = sessions[0];
    if (!session) return null;
    if (session.revoked_at) return null;
    if (new Date(session.expires_at).getTime() <= Date.now()) return null;

    await tx.query("select set_config('app.user_id', $1, true)", [session.user_id]);
    const users = await tx.query<UserRow>(
      `select id, email, password_hash, email_verified_at, totp_secret, totp_enabled_at
       from users where id = $1`,
      [session.user_id],
    );
    const user = users[0];
    if (!user) return null;

    await tx.query(`update sessions set last_seen_at = now() where id = $1`, [session.id]);
    return { user: toUser(user), sessionId: session.id };
  });
}

export async function logout(db: Db, token: string): Promise<void> {
  if (!token) return;
  await db.transaction(async (tx) => {
    await tx.query("select set_config('app.session_token_hash', $1, true)", [hashToken(token)]);
    await tx.query(`update sessions set revoked_at = now() where token_hash = $1 and revoked_at is null`, [
      hashToken(token),
    ]);
  });
}

/* ------------------------------------------------------- email verification */

export async function verifyEmail(db: Db, token: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.query("select set_config('app.email_token_hash', $1, true)", [hashToken(token)]);
    const rows = await tx.query<{ id: string; user_id: string; purpose: string; expires_at: Date | string; used_at: Date | string | null }>(
      `select id, user_id, purpose, expires_at, used_at from email_tokens where token_hash = $1`,
      [hashToken(token)],
    );
    const row = rows[0];
    if (!row || row.purpose !== "verify_email" || row.used_at || new Date(row.expires_at).getTime() <= Date.now()) {
      throw new ValidationError("That verification link is invalid or has expired");
    }

    await tx.query("select set_config('app.user_id', $1, true)", [row.user_id]);
    await tx.query(`update users set email_verified_at = now(), updated_at = now() where id = $1 and email_verified_at is null`, [
      row.user_id,
    ]);
    await tx.query(`update email_tokens set used_at = now() where id = $1`, [row.id]);
  });
}

export async function resendVerification(
  db: Db,
  emailInput: string,
  ip: string | null = null,
): Promise<{ token: string | null }> {
  const email = normalizeEmail(emailInput);
  const identifier = { email, ip };
  const brandView = await resolveBrand({ db });
  await guard(db, "verify_resend", identifier);
  await registerFailure(db, "verify_resend", identifier);

  const result = await db.transaction(async (tx) => {
    await tx.query("select set_config('app.login_email', $1, true)", [email]);
    const users = await tx.query<{ id: string; email_verified_at: Date | string | null }>(
      `select id, email_verified_at from users where lower(email) = lower($1)`,
      [email],
    );
    const user = users[0];
    if (!user || user.email_verified_at) return { token: null, userId: null as string | null };

    await tx.query("select set_config('app.user_id', $1, true)", [user.id]);
    await tx.query(
      `update email_tokens set used_at = now()
       where user_id = $1 and purpose = 'verify_email' and used_at is null`,
      [user.id],
    );
    const token = await insertEmailToken(tx, user.id, "verify_email", VERIFY_HOURS * 3600 * 1000);
    // Same transaction: a failed resend leaves the queue untouched.
    await enqueue(tx, { to: email, ...verificationEmail(token, nameFromEmail(email), brandView) });
    return { token, userId: user.id };
  });

  await recordSecurityEvent(db, {
    userId: result.userId,
    action: "auth.verification_resent",
    email,
    ip,
  });

  return { token: result.token };
}

/* --------------------------------------------------------- password reset */

export async function requestPasswordReset(
  db: Db,
  emailInput: string,
  ip: string | null = null,
): Promise<{ token: string | null }> {
  const email = normalizeEmail(emailInput);
  const identifier = { email, ip };
  const brandView = await resolveBrand({ db });
  await guard(db, "password_reset", identifier);
  // Counted whether or not the address exists, so the throttle cannot be used
  // to probe for accounts.
  await registerFailure(db, "password_reset", identifier);

  return db.transaction(async (tx) => {
    await tx.query("select set_config('app.login_email', $1, true)", [email]);
    const users = await tx.query<{ id: string }>(`select id from users where lower(email) = lower($1)`, [email]);
    const user = users[0];
    // Never reveal whether the address exists.
    if (!user) return { token: null };

    await tx.query("select set_config('app.user_id', $1, true)", [user.id]);
    const token = await insertEmailToken(tx, user.id, "reset_password", RESET_MINUTES * 60 * 1000);
    // Same transaction: a failed request leaves the queue untouched.
    await enqueue(tx, { to: email, ...resetEmail(token, nameFromEmail(email), brandView) });
    return { token };
  });
}

export async function resetPassword(db: Db, token: string, newPassword: string): Promise<void> {
  const problem = passwordProblem(newPassword);
  if (problem) throw new ValidationError(problem);
  const passwordHash = await hashPassword(newPassword);

  await db.transaction(async (tx) => {
    await tx.query("select set_config('app.email_token_hash', $1, true)", [hashToken(token)]);
    const rows = await tx.query<{ id: string; user_id: string; purpose: string; expires_at: Date | string; used_at: Date | string | null }>(
      `select id, user_id, purpose, expires_at, used_at from email_tokens where token_hash = $1`,
      [hashToken(token)],
    );
    const row = rows[0];
    if (!row || row.purpose !== "reset_password" || row.used_at || new Date(row.expires_at).getTime() <= Date.now()) {
      throw new ValidationError("That reset link is invalid or has expired");
    }

    await tx.query("select set_config('app.user_id', $1, true)", [row.user_id]);
    await tx.query(`update users set password_hash = $2, updated_at = now() where id = $1`, [row.user_id, passwordHash]);
    await tx.query(`update email_tokens set used_at = now() where user_id = $1 and purpose = 'reset_password' and used_at is null`, [
      row.user_id,
    ]);
    // A password change ends every existing session.
    await tx.query(`update sessions set revoked_at = now() where user_id = $1 and revoked_at is null`, [row.user_id]);
  });
}

/* ---------------------------------------------------------------- sessions */

export type SessionSummary = {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  ip: string | null;
  userAgent: string | null;
  current: boolean;
};

/** Live sessions for the signed-in user, newest activity first. */
export async function listSessions(
  db: Db,
  userId: string,
  currentSessionId: string,
): Promise<SessionSummary[]> {
  return withUser(db, userId, async (tx) => {
    const rows = await tx.query<{
      id: string;
      created_at: Date | string;
      last_seen_at: Date | string;
      ip: string | null;
      user_agent: string | null;
    }>(
      `select id, created_at, last_seen_at, ip, user_agent
         from sessions
        where user_id = $1 and revoked_at is null and expires_at > now()
        order by last_seen_at desc`,
      [userId],
    );
    return rows.map((row) => ({
      id: row.id,
      createdAt: new Date(row.created_at).toISOString(),
      lastSeenAt: new Date(row.last_seen_at).toISOString(),
      ip: row.ip ?? null,
      userAgent: row.user_agent ?? null,
      current: row.id === currentSessionId,
    }));
  });
}

/** Revoke one session that belongs to this user. */
export async function revokeSession(db: Db, userId: string, sessionId: string): Promise<boolean> {
  return withUser(db, userId, async (tx) => {
    const rows = await tx.query<{ id: string }>(
      `update sessions set revoked_at = now()
        where id = $1 and user_id = $2 and revoked_at is null
        returning id`,
      [sessionId, userId],
    );
    return rows.length > 0;
  });
}

/** Revoke every session, optionally keeping the caller's own. */
export async function revokeAllSessions(db: Db, userId: string, keepSessionId?: string): Promise<number> {
  return withUser(db, userId, async (tx) => {
    const rows = await tx.query<{ id: string }>(
      `update sessions set revoked_at = now()
        where user_id = $1 and revoked_at is null and ($2::uuid is null or id <> $2)
        returning id`,
      [userId, keepSessionId ?? null],
    );
    return rows.length;
  });
}

/* ---------------------------------------------------------------- 2FA (TOTP) */

export async function startTotpSetup(db: Db, userId: string): Promise<{ secret: string }> {
  const secret = generateTotpSecret();
  await withUser(db, userId, async (tx) => {
    await tx.query(`update users set totp_secret = $2, totp_enabled_at = null, updated_at = now() where id = $1`, [
      userId,
      secret,
    ]);
  });
  return { secret };
}

export async function confirmTotpSetup(
  db: Db,
  userId: string,
  code: string,
  ip: string | null = null,
): Promise<{ secret: string; codes: string[] }> {
  const emails = await withUser(db, userId, (tx) =>
    tx.query<{ email: string }>(`select email from users where id = $1`, [userId]),
  );
  const identifier = { email: emails[0]?.email ?? userId, ip };
  await guard(db, "totp", identifier);

  // A wrong code must commit its failure counter, so the check returns a boolean
  // and the throw happens after that transaction closes.
  const accepted = await withUser(db, userId, async (tx) => {
    const rows = await tx.query<{ totp_secret: string | null }>(`select totp_secret from users where id = $1`, [userId]);
    const secret = rows[0]?.totp_secret;
    if (!secret) throw new ValidationError("Start the 2FA setup again");
    if (!verifyTotp(secret, code)) return false;
    await tx.query(`update users set totp_enabled_at = now(), updated_at = now() where id = $1`, [userId]);
    return true;
  });

  if (!accepted) {
    await registerFailure(db, "totp", identifier);
    throw new ValidationError("That code is not valid");
  }
  await clearFailures(db, "totp", identifier);

  // Generate and persist recovery codes now that 2FA is enabled. They are shown
  // once and stored only as hashes.
  const secret = (await withUser(db, userId, (tx) =>
    tx.query<{ totp_secret: string | null }>(`select totp_secret from users where id = $1`, [userId]),
  ))[0]?.totp_secret;
  if (!secret) throw new ValidationError("Start the 2FA setup again");
  const codes = recoveryCodes();
  await withUser(db, userId, async (tx) => {
    for (const code of codes) {
      await tx.query(
        `insert into recovery_codes (user_id, code_hash) values ($1, $2)`,
        [userId, hashToken(code)],
      );
    }
  });
  return { secret, codes };
}

/** Ten single-use recovery codes, each shown once and stored as a SHA-256 hash. */
function recoveryCodes(): string[] {
  const codes: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    const block = Array.from({ length: 5 }, () =>
        String.fromCharCode(65 + Math.floor(Math.random() * 26)),
      ).join("") +
      Array.from({ length: 5 }, () =>
        String.fromCharCode(48 + Math.floor(Math.random() * 10)),
      ).join("");
    codes.push(block);
  }
  return codes;
}
