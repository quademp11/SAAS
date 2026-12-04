#!/usr/bin/env bun
/**
 * Recovery for an existing admin: re-enroll TOTP and/or reset the password.
 *
 *   cd admin
 *   ADMIN_DATABASE_URL=postgres://admin_app:... bun run admin:recover -- \
 *     --email you@example.com --reset-totp --reset-password
 *
 * There is no self-service reset anywhere in the admin app, by design. This
 * command is the documented break-glass path: direct database access through
 * the `admin_app` role, a refusal in production unless `--allow-production` is
 * passed, a refusal of a non-loopback database without `--allow-remote`, an
 * `admin_events` row that says what was reset, and every session for that admin
 * revoked so a stolen cookie cannot outlive the reset.
 *
 * A new password is generated and printed once when `--reset-password` is used;
 * a new TOTP secret and otpauth URI when `--reset-totp` is used. Nothing is
 * emailed. The person must have already proved their identity out of band.
 */

import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import { hashPassword, passwordProblem } from "../../src/server/auth/password.ts";
import { generateTotpSecret, otpauthUrl } from "../../src/server/auth/totp.ts";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback = null) => {
  const index = args.indexOf(name);
  return index === -1 ? fallback : args[index + 1] ?? fallback;
};

const email = (value("--email") ?? "").trim().toLowerCase();
const resetTotp = flag("--reset-totp");
const resetPassword = flag("--reset-password");
const allowProduction = flag("--allow-production");
const allowRemote = flag("--allow-remote");
const url = process.env.ADMIN_DATABASE_URL?.trim();

if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error("Pass --email the-admin@example.com");
  process.exit(1);
}
if (!resetTotp && !resetPassword) {
  console.error("Pass --reset-totp, --reset-password, or both. Nothing is changed without one.");
  process.exit(1);
}
if (!url) {
  console.error("ADMIN_DATABASE_URL is required (the admin_app role).");
  process.exit(1);
}

const parsed = new URL(url);
const loopback = ["127.0.0.1", "localhost", "::1"].includes(parsed.hostname);
if (process.env.NODE_ENV === "production" && !allowProduction) {
  console.error("Refusing to reset an admin in production without --allow-production.");
  process.exit(1);
}
if (!loopback && !allowRemote) {
  console.error(`Refusing a non-loopback database (${parsed.hostname}) without --allow-remote.`);
  process.exit(1);
}
if (parsed.username !== "admin_app") {
  console.error(`ADMIN_DATABASE_URL connects as ${parsed.username}; recovery must use admin_app.`);
  process.exit(1);
}

const password = resetPassword ? randomBytes(18).toString("base64url") : null;
if (password) {
  const problem = passwordProblem(password);
  if (problem) throw new Error(`generated password rejected: ${problem}`);
}
const passwordHash = password ? await hashPassword(password) : null;
const totpSecret = resetTotp ? generateTotpSecret() : null;

const pool = new Pool({ connectionString: url, max: 1 });
try {
  const found = await pool.query(
    `select id, email, disabled_at from admin_users where lower(email) = lower($1)`,
    [email],
  );
  const admin = found.rows[0];
  if (!admin) {
    console.error(`No admin account uses ${email}.`);
    process.exit(1);
  }

  const changed = [];
  if (passwordHash) {
    await pool.query(`update admin_users set password_hash = $2 where id = $1`, [admin.id, passwordHash]);
    changed.push("password");
  }
  if (totpSecret) {
    await pool.query(
      `update admin_users set totp_secret = $2, totp_enrolled_at = now() where id = $1`,
      [admin.id, totpSecret],
    );
    changed.push("TOTP re-enrolled");
  }

  const revoked = await pool.query(
    `update admin_sessions set revoked_at = now()
      where admin_user_id = $1 and revoked_at is null
      returning id`,
    [admin.id],
  );

  await pool.query(`insert into admin_events (admin_user_id, action, detail) values ($1, 'recovery', $2)`, [
    admin.id,
    `${changed.join(" and ")} reset by the recovery command; ${revoked.rowCount} session(s) revoked`,
  ]);

  console.log(`Recovered ${admin.email}. ${revoked.rowCount} active session(s) were revoked.`);
  if (password) console.log(`\n  new password: ${password}`);
  if (totpSecret) {
    console.log(`  new TOTP:     ${totpSecret}`);
    console.log(`  URI:          ${otpauthUrl("Platform admin", admin.email, totpSecret)}`);
  }
  console.log("\nThese values are shown once. Every device must sign in again with a code.");
  if (admin.disabled_at) {
    console.log("\nNote: this admin is disabled. Recovery did not re-enable the account.");
  }
} catch (error) {
  console.error(`recovery failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
