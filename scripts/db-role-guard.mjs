/**
 * Fail unless the connection is the non-owner app role.
 *
 * CI and the deployed staging job connect as `app_user`; if a credential mix-up
 * ever pointed them at the owner instead, the row-level security tests would
 * still pass while protecting nothing. This runs the same check the test
 * harness runs, before the app is allowed to start.
 *
 *   DATABASE_URL=postgres://app_user:...@host/db bun scripts/db-role-guard.mjs
 */

import { Pool } from "pg";

const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error("DATABASE_URL is required (the app role, not the owner).");
  process.exit(1);
}

const TENANT_TABLES = [
  "users",
  "sessions",
  "email_tokens",
  "businesses",
  "memberships",
  "audit_log",
  "accounts",
  "number_sequences",
  "journal_entries",
  "journal_lines",
];

const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 5000 });

try {
  const { rows } = await pool.query(
    `select current_user,
            session_user,
            coalesce((select rolsuper from pg_roles where rolname = current_user), false) as superuser,
            coalesce((select rolbypassrls from pg_roles where rolname = current_user), false) as bypassrls,
            (select count(*)::int
               from pg_class c
               join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = current_schema()
                and c.relname = any($1::text[])
                and c.relowner = (select oid from pg_roles where rolname = current_user)) as owned_tables`,
    [TENANT_TABLES],
  );
  const state = rows[0];

  const problems = [];
  if (state.current_user !== "app_user") {
    problems.push(`current_user is ${state.current_user}, expected app_user`);
  }
  if (state.superuser) problems.push("the role is a superuser");
  if (state.bypassrls) problems.push("the role has BYPASSRLS");
  if (Number(state.owned_tables) > 0) problems.push(`the role owns ${state.owned_tables} tenant table(s)`);
  if (state.session_user !== state.current_user) {
    problems.push(`session_user ${state.session_user} differs from current_user ${state.current_user}`);
  }

  if (problems.length > 0) {
    console.error(`role guard failed: ${problems.join("; ")}`);
    process.exitCode = 1;
  } else {
    console.log("role guard: app_user, no superuser, no BYPASSRLS, owns no tenant tables.");
  }
} catch (error) {
  console.error(`role guard failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
