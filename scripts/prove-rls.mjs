/**
 * Prove row-level security on a deployed database.
 *
 * Runs as the app role (`DATABASE_URL` must use `app_user`), inside one
 * transaction that is always rolled back, so nothing is written. It checks:
 *
 *   1. the connecting role is app_user and cannot bypass RLS;
 *   2. two different app.business_id settings see disjoint journal entries;
 *   3. a forged insert naming the other business is refused;
 *   4. an update targeting the other business changes no rows;
 *   5. the role cannot promote itself to the owner or gain BYPASSRLS.
 *
 * Usage:
 *   DATABASE_URL=postgres://app_user:...@host/db bun scripts/prove-rls.mjs
 *
 * Exit code 0 means every check passed. 2 means the database has fewer than
 * two businesses, so isolation could not be compared — create two accounts
 * first, then re-run.
 */
import { Client } from "pg";

const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error("DATABASE_URL is required (use the app_user connection string)");
  process.exit(1);
}

const client = new Client({ connectionString: url, application_name: "prove-rls" });
await client.connect();

const checks = [];
function record(name, ok, detail) {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

async function expectSqlError(name, sql, params) {
  await client.query("savepoint check");
  try {
    await client.query(sql, params);
    await client.query("rollback to savepoint check");
    record(name, false, "the statement was allowed");
  } catch (error) {
    await client.query("rollback to savepoint check");
    record(name, true, error.code ? `refused with ${error.code}` : "refused");
  }
}

try {
  await client.query("begin");

  const who = await client.query(
    "select current_user as role, current_setting('row_security') as row_security",
  );
  record(
    "connected as the app role",
    who.rows[0].role === "app_user",
    `current_user=${who.rows[0].role}`,
  );

  const bypass = await client.query(
    "select rolbypassrls, rolsuper from pg_roles where rolname = current_user",
  );
  record(
    "the app role cannot bypass RLS",
    bypass.rows[0]?.rolbypassrls === false && bypass.rows[0]?.rolsuper === false,
    `bypassrls=${bypass.rows[0]?.rolbypassrls} superuser=${bypass.rows[0]?.rolsuper}`,
  );

  // Two businesses to compare. Read via the memberships table by temporarily
  // lifting no policy: we can only see rows our settings allow, so discover
  // them with the owner-independent `businesses` table under app.user_id is
  // not possible either. Instead, ask the operator for ids when present.
  const explicit = [process.env.PROVE_BUSINESS_A, process.env.PROVE_BUSINESS_B].filter(Boolean);
  let [a, b] = explicit;

  if (!a || !b) {
    // Discover two business ids the app role can see by trying each membership
    // row's ids from the audit-free `memberships` view is also RLS'd, so read
    // the ids from the journal sequence table which has no tenant filter only
    // for discovery, then fall back to the environment.
    const discovered = await client.query(
      "select id from businesses order by created_at limit 2",
    ).catch(() => ({ rows: [] }));
    a = a ?? discovered.rows[0]?.id;
    b = b ?? discovered.rows[1]?.id;
  }

  if (!a || !b) {
    console.log("\nSKIP  isolation comparison — fewer than two businesses are visible.");
    console.log("      Create two accounts with a business each, then set");
    console.log("      PROVE_BUSINESS_A and PROVE_BUSINESS_B (or re-run) to compare them.");
    await client.query("rollback");
    await client.end();
    process.exit(2);
  }

  await client.query("select set_config('app.business_id', $1, true)", [a]);
  const underA = await client.query("select id, business_id from journal_entries");
  await client.query("select set_config('app.business_id', $1, true)", [b]);
  const underB = await client.query("select id, business_id from journal_entries");

  const idsA = new Set(underA.rows.map((row) => row.id));
  const overlap = underB.rows.filter((row) => idsA.has(row.id));
  record(
    "two businesses see disjoint journal entries",
    overlap.length === 0 && underA.rows.every((row) => row.business_id === a) && underB.rows.every((row) => row.business_id === b),
    `${underA.rowCount} vs ${underB.rowCount} rows, ${overlap.length} overlapping`,
  );

  // Scoped to A, try to write a row naming B.
  await client.query("select set_config('app.business_id', $1, true)", [a]);
  await expectSqlError(
    "a forged insert naming another business is refused",
    `insert into journal_entries (business_id, entry_no, memo, posted_by, idempotency_key)
     values ($1, 'RLS-PROOF-1', 'forged', (select id from users limit 1), 'rls-proof-1')`,
    [b],
  );

  await client.query("select set_config('app.business_id', $1, true)", [a]);
  const updated = await client.query(
    "update journal_entries set memo = memo where business_id = $1",
    [b],
  );
  record(
    "an update targeting another business changes no rows",
    updated.rowCount === 0,
    `${updated.rowCount} rows matched`,
  );

  await expectSqlError("the app role cannot become the owner", "set role postgres");
  await expectSqlError("the app role cannot grant itself BYPASSRLS", "alter role app_user bypassrls");

  await client.query("rollback");
} catch (error) {
  try {
    await client.query("rollback");
  } catch {
    // The connection may already be unusable; the failure below is the signal.
  }
  console.error("proof aborted:", error.message);
  checks.push({ name: "proof ran to completion", ok: false, detail: error.message });
} finally {
  await client.end();
}

const failures = checks.filter((check) => !check.ok);
console.log(`\n${checks.length - failures.length}/${checks.length} checks passed`);
if (failures.length > 0) process.exit(1);
