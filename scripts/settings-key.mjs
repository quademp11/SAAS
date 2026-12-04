/**
 * SETTINGS_ENCRYPTION_KEY helpers.
 *
 *   bun run settings:keygen   generate a key (prints it once, to stdout)
 *   bun run settings:check    verify the configured key ring without a database
 *
 * The key is read only from the environment. It is never written to a file in
 * this repo, never stored in the database, and never logged by the app. If it is
 * lost, every stored secret must be entered again — the settings values
 * themselves survive, only the secrets (currently the email API key) are gone.
 *
 * Rotation, in order:
 *   1. Generate a new key with `settings:keygen`.
 *   2. Put the old key in SETTINGS_ENCRYPTION_KEY_PREVIOUS and the new key in
 *      SETTINGS_ENCRYPTION_KEY, then redeploy/restart.
 *   3. Run `bun run settings:rotate` once. It rewrites every secret with the
 *      new key and prints counts only.
 *   4. Remove SETTINGS_ENCRYPTION_KEY_PREVIOUS and redeploy.
 *   5. Run `bun run settings:check` again; it fails if any stored secret is
 *      still encrypted with a key that is no longer configured.
 */

import { randomBytes } from "node:crypto";
import { ENCRYPTION_KEY_ENV, PREVIOUS_KEY_ENV, keyRing, keyRingProblems } from "../src/server/settings/crypto.ts";

const command = process.argv[2] ?? "--help";
const env = process.env;

if (command === "--generate") {
  const key = randomBytes(32).toString("base64");
  console.log(key);
  console.error(
    "\nWrite that value straight into the host's secret store as " +
      `${ENCRYPTION_KEY_ENV} and keep an offline copy. It is not recoverable from ` +
      "the database. Do not commit it, do not paste it into a ticket or a chat, and " +
      "do not keep it in a file in this repository.",
  );
  process.exit(0);
}

if (command === "--check") {
  const ring = keyRing(env);
  const problems = keyRingProblems(env);
  // A check with no key must fail: it is the operator's question "is this
  // deployment able to read its secrets", and "no" is the answer.
  if (!ring && problems.length === 0) {
    problems.push(`${ENCRYPTION_KEY_ENV} is not set, so no stored secret can be read`);
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`FAIL ${problem}`);
    process.exit(1);
  }
  console.log(`settings key ring: current key ${ring.current.id}`);
  if (ring.previous) console.log(`  previous key ${ring.previous.id} (rotation in progress)`);

  // Step 5 of the rotation: every stored secret must decrypt with this ring.
  const url = env.DATABASE_URL?.trim();
  if (!url) {
    console.log("no DATABASE_URL: the ring is valid, but no stored secret was checked");
    process.exit(0);
  }

  const { Pool } = await import("pg");
  const { secretIsOrphaned } = await import("../src/server/settings/crypto.ts");
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    // The active rows are what the app serves; a rotation only rewrites those.
    // Older versions are append-only history and stay encrypted with the key
    // that wrote them, so a rollback across a rotation needs that key too.
    const rows = await pool.query(
      `select a.key, v.value
         from platform_settings_active a
         join platform_setting_versions v on v.key = a.key and v.version = a.version
        where v.is_secret = true`,
    );
    const orphaned = rows.rows.filter((row) => secretIsOrphaned(String(row.value), ring));
    if (orphaned.length > 0) {
      for (const row of orphaned) {
        console.error(`FAIL ${row.key} needs a key that is no longer configured`);
      }
      console.error(`FAIL ${orphaned.length} active secret(s) are unreadable with this key ring`);
      process.exit(1);
    }
    const historical = await pool.query(
      `select count(*)::int as count
         from platform_setting_versions v
        where v.is_secret = true
          and not exists (
            select 1 from platform_settings_active a where a.key = v.key and a.version = v.version
          )`,
    );
    console.log(
      `active secrets: ${rows.rows.length} checked, all decrypt with a configured key` +
        (Number(historical.rows[0]?.count ?? 0) > 0
          ? `; ${historical.rows[0].count} historical version(s) still need the key that wrote them`
          : ""),
    );
  } finally {
    await pool.end();
  }
  process.exit(0);
}

console.error("usage: bun scripts/settings-key.mjs --generate | --check");
process.exit(1);
