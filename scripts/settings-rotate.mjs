/**
 * Re-encrypt every stored secret with the current SETTINGS_ENCRYPTION_KEY.
 *
 * Run once during a rotation, with both SETTINGS_ENCRYPTION_KEY (new) and
 * SETTINGS_ENCRYPTION_KEY_PREVIOUS (old) set, connecting with the migrator
 * role (DATABASE_URL). It appends a new version per secret and moves the active
 * pointer, exactly like a publish; audit rows are appended for every change.
 *
 *   bun run settings:rotate --dry-run   count what would change (default)
 *   bun run settings:rotate --apply     perform the rotation
 *
 * It prints counts only. It never prints a ciphertext or a plaintext value.
 */

import { Pool } from "pg";
import { ENCRYPTION_KEY_ENV, PREVIOUS_KEY_ENV, keyRing, reencryptSecret } from "../src/server/settings/crypto.ts";
import { SETTINGS, isSettingKey } from "../src/server/settings/registry.ts";

const apply = process.argv.includes("--apply");
const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error("DATABASE_URL is required (use the migrator role).");
  process.exit(1);
}

const ring = keyRing();
if (!ring) {
  console.error(`${ENCRYPTION_KEY_ENV} is not set.`);
  process.exit(1);
}
if (!ring.previous) {
  console.error(
    `${PREVIOUS_KEY_ENV} is not set. A rotation needs the old key to decrypt what it wrote.`,
  );
  process.exit(1);
}

const pool = new Pool({ connectionString: url, max: 1 });
let rewritten = 0;
let skipped = 0;
let failed = 0;

try {
  const active = await pool.query(
    `select a.key, v.version, v.value
       from platform_settings_active a
       join platform_setting_versions v on v.key = a.key and v.version = a.version
      where v.is_secret = true`,
  );

  for (const row of active.rows) {
    if (!isSettingKey(row.key) || SETTINGS[row.key].scope !== "secret") {
      console.error(`skip ${row.key}: not a secret setting in this build`);
      failed += 1;
      continue;
    }

    try {
      const updated = reencryptSecret(String(row.value), ring, row.key);
      if (!updated) {
        skipped += 1;
        continue;
      }
      if (!apply) {
        rewritten += 1;
        continue;
      }

      const client = await pool.connect();
      try {
        await client.query("begin");
        const next = await client.query(
          `select coalesce(max(version), 0) + 1 as version from platform_setting_versions where key = $1`,
          [row.key],
        );
        const version = Number(next.rows[0]?.version ?? 1);
        await client.query(
          `insert into platform_setting_versions
             (key, version, value, is_secret, reason, previous_version)
           values ($1, $2, $3::jsonb, true, $4, $5)`,
          [row.key, version, JSON.stringify(updated), "rotation of the encryption key", Number(row.version)],
        );
        await client.query(
          `insert into platform_settings_active (key, version, updated_at)
           values ($1, $2, now())
           on conflict (key) do update set version = excluded.version, updated_at = now()`,
          [row.key, version],
        );
        await client.query(
          `insert into platform_setting_audit
             (key, version, previous_version, action, value_kind, reason)
           values ($1, $2, $3, 'publish', 'secret', $4)`,
          [row.key, version, Number(row.version), "rotation of the encryption key"],
        );
        await client.query("commit");
        rewritten += 1;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      failed += 1;
      console.error(`FAIL ${row.key}: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  }

  console.log(
    `rotation ${apply ? "applied" : "dry run"}: ${rewritten} rewritten, ${skipped} already current, ${failed} failed`,
  );
  if (skipped > 0 && failed === 0) {
    console.log(`Once nothing needs the previous key, remove ${PREVIOUS_KEY_ENV}.`);
  }
  if (failed > 0) process.exitCode = 1;
} finally {
  await pool.end();
}
