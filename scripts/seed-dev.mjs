/**
 * Development seed: one verified demo user and one demo business, created
 * through the real services as `app_user` so RLS and the starter chart behave
 * exactly as they do in the app. Safe to run repeatedly: it does nothing when
 * the demo user and business already exist.
 *
 *   DATABASE_URL=postgres://app_user:...@127.0.0.1:5432/saas_dev bun scripts/seed-dev.mjs
 *
 * It refuses to run in production, and refuses a database that is not on
 * loopback unless `--allow-remote` is passed explicitly: the account it creates
 * has a published password.
 */

import { randomUUID } from "node:crypto";
import { hashPassword } from "../src/server/auth/password.ts";
import { createBusiness, listBusinesses } from "../src/server/businesses.ts";
import { pgDb } from "../src/server/db.ts";
import { seedRefusal } from "./lib/seed-guard.mjs";

const url = process.env.DATABASE_URL?.trim();
const refusal = seedRefusal({
  nodeEnv: process.env.NODE_ENV,
  databaseUrl: url,
  allowRemote: process.argv.includes("--allow-remote"),
});
if (refusal) {
  console.error(refusal);
  process.exit(1);
}

const EMAIL = "demo@example.test";
const PASSWORD = "demo-password-1234";
const BUSINESS = { name: "Demo Trading LLC", currency: "AED", country: "AE" };

const db = pgDb({ connectionString: url, max: 2, application_name: "saas-dev-seed" });

try {
  const existing = await db.transaction(async (tx) => {
    await tx.query("select set_config('app.login_email', $1, true)", [EMAIL]);
    const rows = await tx.query(
      `select id, email_verified_at from users where lower(email) = lower($1)`,
      [EMAIL],
    );
    return rows[0];
  });

  let userId = existing?.id;

  if (!userId) {
    userId = randomUUID();
    const passwordHash = await hashPassword(PASSWORD);
    await db.transaction(async (tx) => {
      await tx.query("select set_config('app.user_id', $1, true)", [userId]);
      await tx.query(
        `insert into users (id, email, password_hash, email_verified_at) values ($1, $2, $3, now())`,
        [userId, EMAIL, passwordHash],
      );
    });
    console.log(`  created demo user ${EMAIL}`);
  } else {
    console.log(`  demo user ${EMAIL} already exists`);
    if (!existing.email_verified_at) {
      await db.transaction(async (tx) => {
        await tx.query("select set_config('app.user_id', $1, true)", [userId]);
        await tx.query(`update users set email_verified_at = now(), updated_at = now() where id = $1`, [userId]);
      });
      console.log("  marked the demo user as verified");
    }
  }

  const businesses = await listBusinesses(db, userId);
  if (businesses.length === 0) {
    const business = await createBusiness(db, userId, BUSINESS);
    console.log(`  created demo business ${business.name} (${business.id})`);
  } else {
    console.log(`  demo business ${businesses[0].name} already exists`);
  }
} finally {
  await db.close();
}
