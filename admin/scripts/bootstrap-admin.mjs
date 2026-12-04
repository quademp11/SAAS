#!/usr/bin/env bun
/**
 * Create the first admin account. There is no public signup route anywhere in
 * the admin app, so this command is the only way an admin comes into existence.
 *
 *   ADMIN_DATABASE_URL=postgres://admin_app:... bun run admin:bootstrap -- --email you@example.com
 *
 * It prints the password and TOTP secret exactly once. Refuses production
 * without --allow-production, and refuses a non-loopback database without
 * --allow-remote, so a mistyped DSN cannot quietly seed a live deployment.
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
const role = value("--role", "owner");
const allowProduction = flag("--allow-production");
const allowRemote = flag("--allow-remote");
const url = process.env.ADMIN_DATABASE_URL?.trim();

if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error("Pass --email you@example.com");
  process.exit(1);
}
if (!["owner", "support", "finance", "viewer"].includes(role)) {
  console.error("--role must be owner, support, finance or viewer");
  process.exit(1);
}
if (!url) {
  console.error("ADMIN_DATABASE_URL is required (the admin_app role).");
  process.exit(1);
}

const parsed = new URL(url);
const loopback = ["127.0.0.1", "localhost", "::1"].includes(parsed.hostname);
if (process.env.NODE_ENV === "production" && !allowProduction) {
  console.error("Refusing to create an admin in production without --allow-production.");
  process.exit(1);
}
if (!loopback && !allowRemote) {
  console.error(`Refusing a non-loopback database (${parsed.hostname}) without --allow-remote.`);
  process.exit(1);
}
if (parsed.username !== "admin_app") {
  console.error(`ADMIN_DATABASE_URL connects as ${parsed.username}; the bootstrap must use admin_app.`);
  process.exit(1);
}

const password = randomBytes(18).toString("base64url");
const problem = passwordProblem(password);
if (problem) throw new Error(`generated password rejected: ${problem}`);
const passwordHash = await hashPassword(password);
const totpSecret = generateTotpSecret();

const pool = new Pool({ connectionString: url, max: 1 });
try {
  const existing = await pool.query(`select count(*)::int as count from admin_users`);
  if (Number(existing.rows[0]?.count ?? 0) > 0) {
    console.error("An admin account already exists; bootstrap creates the first one only.");
    process.exit(1);
  }
  const inserted = await pool.query(
    `insert into admin_users (email, password_hash, totp_secret, totp_enrolled_at, role)
     values ($1, $2, $3, now(), $4)
     returning id`,
    [email, passwordHash, totpSecret, role],
  );
  await pool.query(`insert into admin_events (admin_user_id, action, detail) values ($1, 'bootstrap', $2)`, [
    inserted.rows[0].id,
    `first admin (${role}) created by the bootstrap command`,
  ]);

  console.log("Admin created. These values are shown once and never again.\n");
  console.log(`  email:    ${email}`);
  console.log(`  role:     ${role}`);
  console.log(`  password: ${password}`);
  console.log(`  TOTP:     ${totpSecret}`);
  console.log(`  URI:      ${otpauthUrl("Platform admin", email, totpSecret)}`);
  console.log("\nAdd the URI to an authenticator app now; a code is required on every sign-in.");
} catch (error) {
  console.error(`bootstrap failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
