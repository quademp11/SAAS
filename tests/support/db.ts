/**
 * Test database seam.
 *
 * Two backends run the same tests with the same migration SQL:
 *
 * - PGlite (default): the Postgres kernel compiled to WASM, so the suite runs
 *   on a machine with nothing installed. Still `app_user`, still forced RLS.
 * - Real Postgres (when TEST_DATABASE_URL is set, as in CI): a throwaway schema
 *   per test process, `app_user` given LOGIN, RLS forced. This is the only way
 *   to exercise the `pg` driver, real concurrency, `inet` parsing and
 *   server-side timezone behaviour.
 *
 * Every database this file hands out is first checked by `assertAppRole`: the
 * connection must be `app_user`, must not be a superuser or BYPASSRLS, and
 * must own none of the tenant tables. Without that check a harness mistake
 * silently turns every RLS test green while proving nothing — which is exactly
 * what happened when a connection string connected as the owner.
 */

import { PGlite } from "@electric-sql/pglite";
import { createHash, randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { setDefaultTimeout } from "bun:test";
import { pgDb, type Db } from "../../src/server/db";

// Bun loads each test file in its own module context, so a timeout set in the
// bunfig preload does not reach these files. Every database test imports this
// module, and building a migrated PGlite database takes 5–9 seconds on a loaded
// laptop (the slowest measured test was 7.5s), which is past Bun's 5s default.
// 30s keeps plain `bun test` trustworthy without hiding a real hang.
setDefaultTimeout(30_000);

export type TestDatabase = {
  db: Db;
  pg: PGlite | null;
  /**
   * The owner/migrator connection: the stand-in for the admin app in step 2.
   * Platform settings writes are granted to `admin_app` and the migrator, never
   * to `app_user`, so tests that publish use this connection and tests that
   * read use `db`.
   */
  platform: Db;
  /** Run raw SQL as the app role (still inside RLS). */
  exec(sql: string): Promise<void>;
  backend: "pglite" | "postgres";
};

export const realPostgres = Boolean(process.env.TEST_DATABASE_URL?.trim());

/** Tenant tables the guard checks for ownership. */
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

export type AppRoleState = {
  current_user: string;
  session_user: string;
  superuser: boolean;
  bypassrls: boolean;
  owned_tables: number;
};

/** The facts the guard judges. Exported so a test can prove it fails. */
export async function appRoleState(db: Db): Promise<AppRoleState> {
  const rows = await db.query<AppRoleState>(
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
  if (!state) throw new Error("Could not read the connection's role");
  return {
    current_user: String(state.current_user),
    session_user: String(state.session_user),
    superuser: Boolean(state.superuser),
    bypassrls: Boolean(state.bypassrls),
    owned_tables: Number(state.owned_tables),
  };
}

/**
 * Refuse to run tenant-isolation tests on a connection that can ignore RLS.
 * Throws with every problem at once so a misconfiguration is one failure, not
 * a hundred confusing ones.
 */
export async function assertAppRole(db: Db): Promise<void> {
  const state = await appRoleState(db);
  const problems: string[] = [];
  if (state.current_user !== "app_user") {
    problems.push(`current_user is ${state.current_user}, expected app_user`);
  }
  if (state.superuser) problems.push("the role is a superuser");
  if (state.bypassrls) problems.push("the role has BYPASSRLS");
  if (state.owned_tables > 0) {
    problems.push(`the role owns ${state.owned_tables} tenant table(s), so FORCE RLS does not bind it`);
  }
  if (problems.length > 0) {
    throw new Error(
      `Refusing to run RLS tests: ${problems.join("; ")}. ` +
        "The suite must connect as the non-owner app_user.",
    );
  }
}

/** Every migration, in filename order, as one script. */
export async function migrationSql(): Promise<string> {
  const dir = path.join(process.cwd(), "db", "migrations");
  const files = (await readdir(dir)).filter((file) => file.endsWith(".sql")).sort();
  const parts: string[] = [];
  for (const file of files) parts.push(await readFile(path.join(dir, file), "utf8"));
  return parts.join("\n\n");
}

/**
 * The owner connection for PGlite. The suite's sessions run as `app_user`, so
 * each call resets the role, runs, and switches back. PGlite has a single
 * connection: this is safe because the tests are sequential per file and this
 * wrapper never overlaps another statement.
 */
function pgliteOwnerDb(pg: PGlite): Db {
  const asOwner = async <T>(fn: () => Promise<T>): Promise<T> => {
    await pg.exec("reset role");
    try {
      return await fn();
    } finally {
      await pg.exec("set role app_user");
    }
  };

  return {
    async query(text, values) {
      return asOwner(async () => (await pg.query(text, values as unknown[] | undefined)).rows as never[]);
    },
    async transaction(fn) {
      return asOwner(() =>
        pg.transaction(async (tx) =>
          fn({
            async query(text, values) {
              return (await tx.query(text, values as unknown[] | undefined)).rows as never[];
            },
          }),
        ),
      );
    },
    async close() {},
  };
}

export function pgliteDb(pg: PGlite): Db {
  return {
    async query(text, values) {
      const result = await pg.query(text, values as unknown[] | undefined);
      return result.rows as never[];
    },
    async transaction(fn) {
      return pg.transaction(async (tx) =>
        fn({
          async query(text, values) {
            const result = await tx.query(text, values as unknown[] | undefined);
            return result.rows as never[];
          },
        }),
      );
    },
    async close() {
      await pg.close();
    },
  };
}

async function freshPgliteDatabase(): Promise<TestDatabase> {
  const pg = new PGlite();
  await pg.exec(await migrationSql());
  // Everything after this point runs as the app role, not the owner.
  await pg.exec("set role app_user");

  const db = pgliteDb(pg);
  await assertAppRole(db);

  return {
    pg,
    db,
    platform: pgliteOwnerDb(pg),
    backend: "pglite",
    async exec(statement: string) {
      await pg.exec(statement);
    },
  };
}

/*
 * Real Postgres.
 *
 * A schema per test process keeps parallel test files apart without a database
 * per file. The role password is derived from the admin URL rather than
 * randomised, because Postgres role passwords are cluster-wide: two test
 * processes racing to set different passwords would break each other.
 *
 * That cluster-wide password is why this file refuses a cluster that also hosts
 * the development database: rotating `app_user` there would break the running
 * app. Use `bun run test:pg` (a throwaway cluster) or a dedicated test server.
 */
const ADMIN_URL = process.env.TEST_DATABASE_URL?.trim() ?? "";
const SCHEMA = `test_${process.pid}_${randomBytes(4).toString("hex")}`;
const APP_PASSWORD = createHash("sha256").update(`app-user-password:${ADMIN_URL}`).digest("hex").slice(0, 32);

async function freshPostgresDatabase(): Promise<TestDatabase> {
  const sql = await migrationSql();

  // The suite opens one pool per test and does not close them per test, so
  // idle clients must go back quickly: CI's Postgres allows 100 connections
  // and the suite is already past that ("sorry, too many clients already" when
  // the concurrency test asked for its parallel connections).
  const idle = { idleTimeoutMillis: 100 };
  const admin = new Pool({ connectionString: ADMIN_URL, max: 1, ...idle });
  try {
    const devDb = await admin.query(`select 1 from pg_database where datname = 'saas_dev'`);
    const appDb = process.env.DATABASE_URL?.trim();
    const sameAsApp = appDb
      ? (() => {
          try {
            return new URL(appDb).pathname === new URL(ADMIN_URL).pathname;
          } catch {
            return false;
          }
        })()
      : false;
    if (devDb.rowCount || sameAsApp) {
      throw new Error(
        "Refusing to run real-Postgres tests on the development cluster: role passwords are " +
          "cluster-wide, so this would change app_user's password under the running app. " +
          "Run `bun run test:pg` (a throwaway cluster) or point TEST_DATABASE_URL at a " +
          "dedicated test server.",
      );
    }

    // The migration creates the role too, but it must exist (and be able to log
    // in) before the migration's grants can name it.
    await admin.query(`
      do $$
      begin
        if not exists (select 1 from pg_roles where rolname = 'app_user') then
          create role app_user nologin noinherit nosuperuser nobypassrls;
        end if;
      end
      $$;
    `);
    await admin.query(`alter role app_user with login password '${APP_PASSWORD}'`);
    await admin.query(`drop schema if exists ${SCHEMA} cascade`);
    await admin.query(`create schema ${SCHEMA}`);
    await admin.query(`grant usage on schema ${SCHEMA} to app_user`);
    await admin.query(`set search_path to ${SCHEMA}`);
    await admin.query(sql);
  } finally {
    await admin.end();
  }

  // Not `connectionString`: pg lets the URL's credentials override the
  // explicit ones, which silently connected these tests as the owner (a
  // superuser that bypasses RLS) on a real server.
  const adminUrl = new URL(ADMIN_URL);
  const db = pgDb({
    host: adminUrl.hostname,
    port: Number(adminUrl.port || 5432),
    database: decodeURIComponent(adminUrl.pathname.replace(/^\//, "")),
    user: "app_user",
    password: APP_PASSWORD,
    options: `-c search_path=${SCHEMA}`,
    max: 10,
    ...idle,
  });

  try {
    await assertAppRole(db);
  } catch (error) {
    await db.close();
    throw error;
  }

  const ownerUrl = new URL(ADMIN_URL);
  const platform = pgDb({
    host: ownerUrl.hostname,
    port: Number(ownerUrl.port || 5432),
    database: decodeURIComponent(ownerUrl.pathname.replace(/^\//, "")),
    user: decodeURIComponent(ownerUrl.username),
    password: decodeURIComponent(ownerUrl.password),
    options: `-c search_path=${SCHEMA}`,
    max: 2,
    ...idle,
  });

  return {
    db,
    platform,
    pg: null,
    backend: "postgres",
    async exec(statement: string) {
      await db.query(statement);
    },
  };
}

export async function freshDatabase(): Promise<TestDatabase> {
  return realPostgres ? freshPostgresDatabase() : freshPgliteDatabase();
}
