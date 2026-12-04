import { createHash } from "node:crypto";
import type { Db } from "../../src/server/db";
import { hashPassword, verifyPassword } from "../../src/server/auth/password";
import { verifyTotp } from "../../src/server/auth/totp";
import { clearFailures, guard, registerFailure, safeIp } from "../../src/server/auth/throttle";
import { hashToken, newToken } from "../../src/server/auth/tokens";
import { adminDb } from "./db";

export const SESSION_HOURS = 8;
export const SESSION_IDLE_MINUTES = 30;

export class AdminAuthError extends Error {}

let decoy: string | null = null;

/** Hashed once per process, so an unknown email still costs a full scrypt run. */
async function decoyHash(): Promise<string> {
  if (!decoy) decoy = await hashPassword(newToken());
  return decoy;
}

export type AdminRow = {
  id: string;
  email: string;
  password_hash: string;
  totp_secret: string;
  totp_enrolled_at: string | Date | null;
  role: "owner" | "support" | "finance" | "viewer";
  disabled_at: string | Date | null;
};

export type AdminLoginResult = {
  token: string;
  expiresAt: Date;
  admin: { id: string; email: string; role: AdminRow["role"] };
};

/** Throttle keys are hashes of the normalised address, never the address. */
function throttleId(email: string, ip: string | null) {
  return { email: email.trim().toLowerCase(), ip };
}

export async function login(
  db: Db,
  input: { email: string; password: string; totp: string; ip: string | null; userAgent?: string | null },
): Promise<AdminLoginResult> {
  const email = input.email.trim().toLowerCase();
  if (!email || !input.password) throw new AdminAuthError("Enter your email and password");
  // A code is mandatory on every login, before any password is checked.
  if (!/^\d{6}$/.test(input.totp.replace(/\s/g, ""))) {
    throw new AdminAuthError("Enter the 6-digit code from your authenticator app");
  }

  const identifier = throttleId(email, safeIp(input.ip));
  await guard(db, "admin_login", identifier);

  const rows = await db.query<AdminRow>(
    `select id, email, password_hash, totp_secret, totp_enrolled_at, role, disabled_at
       from admin_users where lower(email) = $1`,
    [email],
  );
  const admin = rows[0];

  // Same message and same work for an unknown address: no account enumeration.
  const passwordOk = await verifyPassword(input.password, admin ? admin.password_hash : await decoyHash());
  const totpOk = Boolean(admin && passwordOk && admin.totp_secret && verifyTotp(admin.totp_secret, input.totp));

  if (!admin || !passwordOk || !totpOk || admin.disabled_at) {
    await registerFailure(db, "admin_login", identifier);
    await db.query(`insert into admin_events (admin_user_id, action, detail, ip) values ($1, $2, $3, $4)`, [
      admin?.id ?? null,
      "login_failed",
      admin ? "password or code rejected" : "unknown account",
      safeIp(input.ip),
    ]);
    throw new AdminAuthError("Email, password or code is not correct");
  }

  if (!admin.totp_enrolled_at) {
    throw new AdminAuthError("Two-factor enrolment is incomplete for this admin");
  }

  await clearFailures(db, "admin_login", identifier);
  const token = newToken();
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 60 * 60 * 1000);
  await db.transaction(async (tx) => {
    await tx.query(
      `insert into admin_sessions
         (admin_user_id, token_hash, expires_at, idle_expires_at, totp_verified_at, ip, user_agent)
       values ($1, $2, $3, now() + $4::interval, now(), $5, $6)`,
      [
        admin.id,
        hashToken(token),
        expiresAt,
        `${SESSION_IDLE_MINUTES} minutes`,
        safeIp(input.ip),
        input.userAgent?.slice(0, 300) ?? null,
      ],
    );
    await tx.query(
      `insert into admin_events (admin_user_id, action, detail, ip) values ($1, 'login', $2, $3)`,
      [admin.id, "password and TOTP accepted", safeIp(input.ip)],
    );
  });

  return { token, expiresAt, admin: { id: admin.id, email: admin.email, role: admin.role } };
}

export type AdminSession = {
  tokenHash: string;
  adminUserId: string;
  email: string;
  role: AdminRow["role"];
  totpEnrolledAt: string | Date | null;
  expiresAt: Date;
};

/**
 * A cookie is only a claim. This is the one place a session is accepted, and it
 * re-checks expiry, idle expiry, revocation, disabling and TOTP verification.
 */
export async function sessionFromToken(token: string): Promise<AdminSession | null> {
  const tokenHash = hashToken(token);
  const rows = await adminDb.query<{
    id: string;
    admin_user_id: string;
    email: string;
    role: AdminRow["role"];
    totp_enrolled_at: string | Date | null;
    expires_at: string | Date;
    idle_expires_at: string | Date;
    revoked_at: string | Date | null;
    totp_verified_at: string | Date | null;
    disabled_at: string | Date | null;
  }>(
    `select s.id, s.admin_user_id, a.email, a.role, a.totp_enrolled_at, s.expires_at,
            s.idle_expires_at, s.revoked_at, s.totp_verified_at, a.disabled_at
       from admin_sessions s
       join admin_users a on a.id = s.admin_user_id
      where s.token_hash = $1`,
    [tokenHash],
  );
  const row = rows[0];
  if (!row || row.revoked_at || row.disabled_at || !row.totp_verified_at) return null;

  const now = Date.now();
  const expiresAt = new Date(row.expires_at);
  if (expiresAt.getTime() <= now) return null;
  if (new Date(row.idle_expires_at).getTime() <= now) return null;

  // Sliding idle window, never past the absolute expiry.
  await adminDb.query(
    `update admin_sessions
        set last_seen_at = now(),
            idle_expires_at = least(expires_at, now() + $2::interval)
      where id = $1`,
    [row.id, `${SESSION_IDLE_MINUTES} minutes`],
  );

  return {
    tokenHash,
    adminUserId: row.admin_user_id,
    email: row.email,
    role: row.role,
    totpEnrolledAt: row.totp_enrolled_at,
    expiresAt,
  };
}

export async function revokeSession(tokenHash: string): Promise<void> {
  await adminDb.query(`update admin_sessions set revoked_at = now() where token_hash = $1 and revoked_at is null`, [
    tokenHash,
  ]);
}

/** A short, non-reversible fingerprint for the audit trail, never the token. */
export function sessionFingerprint(tokenHash: string): string {
  return createHash("sha256").update(`fingerprint:${tokenHash}`).digest("hex").slice(0, 12);
}
