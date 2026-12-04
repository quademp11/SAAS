#!/usr/bin/env bun
/**
 * Write one fake secret through the real settings engine, so a rotation can be
 * rehearsed end to end without a real provider key.
 *
 *   DATABASE_URL=postgres://owner:... SETTINGS_ENCRYPTION_KEY=... \
 *     bun scripts/settings-drill.mjs
 *
 * Creates a short-lived admin session row for an existing owner admin (or a
 * throwaway one), publishes `email.api_key` with a clearly fake value, and
 * prints the new version. Refuses production and a non-loopback database.
 */

import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import { keyRing } from "../src/server/settings/crypto.ts";
import { hashToken } from "../src/server/auth/tokens.ts";
import { publishSetting } from "../src/server/settings/store.ts";

const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error("DATABASE_URL is required (the migrator role).");
  process.exit(1);
}
const parsed = new URL(url);
const loopback = ["127.0.0.1", "localhost", "::1"].includes(parsed.hostname);
if (process.env.NODE_ENV === "production") {
  console.error("Refusing to write a drill secret in production.");
  process.exit(1);
}
if (!loopback) {
  console.error(`Refusing a non-loopback database (${parsed.hostname}).`);
  process.exit(1);
}

const ring = keyRing();
if (!ring) {
  console.error("SETTINGS_ENCRYPTION_KEY is required.");
  process.exit(1);
}

const pool = new Pool({ connectionString: url, max: 1 });
try {
  const existing = await pool.query(
    `select id, totp_enrolled_at from admin_users where role = 'owner' and disabled_at is null limit 1`,
  );
  let adminId = existing.rows[0]?.id;
  if (!adminId) {
    adminId = (
      await pool.query(
        `insert into admin_users (email, password_hash, totp_secret, totp_enrolled_at, role)
         values ('drill@admin.test', 'scrypt$drill-only', 'JBSWY3DPEHPK3PXP', now(), 'owner')
         returning id`,
      )
    ).rows[0].id;
  }

  const tokenHash = hashToken(`drill-${randomBytes(16).toString("hex")}`);
  await pool.query(
    `insert into admin_sessions (admin_user_id, token_hash, expires_at, idle_expires_at, totp_verified_at)
     values ($1, $2, now() + interval '10 minutes', now() + interval '10 minutes', now())`,
    [adminId, tokenHash],
  );

  const actor = {
    adminUserId: adminId,
    sessionTokenHash: tokenHash,
    role: "owner",
    totpEnrolledAt: "2026-12-01T00:00:00Z",
  };

  const fakeSecret = `fake-drill-key-${randomBytes(12).toString("hex")}`;
  const client = await pool.connect();
  let published;
  try {
    await client.query("begin");
    published = await publishSetting(
      {
        async query(text, values) {
          const rows = await client.query(text, values);
          return rows.rows;
        },
      },
      {
        actor,
        key: "email.api_key",
        value: fakeSecret,
        reason: "rotation drill on the development database",
        ring,
      },
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  console.log(`drill secret published as email.api_key v${published.version} (value never printed)`);
} catch (error) {
  console.error(`drill failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
