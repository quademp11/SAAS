/**
 * Give the non-owner app role a password so the app can connect.
 *
 * Running the migration creates app_user as NOLOGIN with no password. Run this
 * once per environment with the migrator DSN and the secret from the host's
 * secret store:
 *
 *   DATABASE_URL=postgres://owner:...@host/db APP_DB_PASSWORD=... bun run db:bootstrap-role
 *
 * Pass ADMIN_APP_PASSWORD too to give the admin app's role a login; it is a
 * separate role with its own password and no tenant access.
 *
 * The passwords are passed as bind parameters and never appear in the SQL text
 * or the process arguments.
 */

import { Pool } from "pg";

const url = process.env.DATABASE_URL?.trim();
const password = process.env.APP_DB_PASSWORD;
const adminPassword = process.env.ADMIN_APP_PASSWORD;

if (!url) {
  console.error("DATABASE_URL is required (use the migrator role, not app_user).");
  process.exit(1);
}
if (!password || password.length < 20) {
  console.error("APP_DB_PASSWORD must be set to at least 20 characters.");
  process.exit(1);
}

const pool = new Pool({ connectionString: url, max: 1 });

try {
  const client = await pool.connect();
  try {
    await client.query("select set_config('app.bootstrap_password', $1, false)", [password]);
    await client.query(`
      do $$
      begin
        execute format(
          'alter role app_user with login password %L',
          current_setting('app.bootstrap_password')
        );
      end
      $$;
    `);
    console.log("app_user can now log in (RLS still applies: no bypass, no owner rights).");

    if (adminPassword) {
      if (adminPassword.length < 20) {
        throw new Error("ADMIN_APP_PASSWORD must be at least 20 characters.");
      }
      await client.query("select set_config('app.bootstrap_password', $1, false)", [adminPassword]);
      await client.query(`
        do $$
        begin
          execute format(
            'alter role admin_app with login password %L',
            current_setting('app.bootstrap_password')
          );
        end
        $$;
      `);
      console.log("admin_app can now log in (settings tables only; no tenant access).");
    }
  } finally {
    client.release();
  }
} catch (error) {
  console.error(`role bootstrap failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
