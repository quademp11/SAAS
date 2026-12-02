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
  input: { email: string; password: string },
): Promise<{ userId: string; verificationToken: string }> {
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

export async function login(
  db: Db,
  input: { email: string; password: string; totp?: string; ip?: string | null; userAgent?: string | null },
): Promise<{ token: string; expiresAt: Date; user: SessionUser }> {
  const email = normalizeEmail(input.email);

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
      throw new UnauthenticatedError("Email or password is incorrect");
    }
    if (!(await verifyPassword(input.password, user.password_hash))) {
      throw new UnauthenticatedError("Email or password is incorrect");
    }

    if (user.totp_enabled_at && user.totp_secret) {
      if (!input.totp?.trim()) {
        throw new UnauthenticatedError("Enter the 6-digit code from your authenticator app");
      }
      if (!verifyTotp(user.totp_secret, input.totp)) {
        throw new UnauthenticatedError("That authenticator code is not valid");
      }
    }

    await tx.query("select set_config('app.user_id', $1, true)", [user.id]);
    const token = newToken();
    const expiresAt = sessionExpiry();
    await tx.query(
      `insert into sessions (user_id, token_hash, expires_at, ip, user_agent)
       values ($1, $2, $3, $4, $5)`,
      [user.id, hashToken(token), expiresAt, input.ip ?? null, input.userAgent ?? null],
    );

    return { token, expiresAt, user: toUser(user) };
  });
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

/* --------------------------------------------------------- password reset */

export async function requestPasswordReset(db: Db, emailInput: string): Promise<{ token: string | null }> {
  const email = normalizeEmail(emailInput);

  return db.transaction(async (tx) => {
    await tx.query("select set_config('app.login_email', $1, true)", [email]);
    const users = await tx.query<{ id: string }>(`select id from users where lower(email) = lower($1)`, [email]);
    const user = users[0];
    // Never reveal whether the address exists.
    if (!user) return { token: null };

    await tx.query("select set_config('app.user_id', $1, true)", [user.id]);
    const token = await insertEmailToken(tx, user.id, "reset_password", RESET_MINUTES * 60 * 1000);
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

export async function confirmTotpSetup(db: Db, userId: string, code: string): Promise<void> {
  await withUser(db, userId, async (tx) => {
    const rows = await tx.query<{ totp_secret: string | null }>(`select totp_secret from users where id = $1`, [userId]);
    const secret = rows[0]?.totp_secret;
    if (!secret) throw new ValidationError("Start the 2FA setup again");
    if (!verifyTotp(secret, code)) throw new ValidationError("That code is not valid");
    await tx.query(`update users set totp_enabled_at = now(), updated_at = now() where id = $1`, [userId]);
  });
}
