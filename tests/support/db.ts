/**
 * Test database seam.
 *
 * Two backends run the same tests with the same migration SQL:
 *
 * - PGlite (default): the Postgres kernel compiled to WASM, so the suite runs
 *   on a machine with nothing installed. Still `app_user`, still forced RLS.
 * - Real Postgres (when TEST_DATABASE_URL is set, as in CI): a throwaway
 *   database per test, `app_user` given LOGIN, RLS forced. This is the only way
 *   to exercise the `pg` driver, real concurrency, `inet` parsing and
 *   server-side timezone behaviour.
 *
 * Speed: the migration is applied ONCE per test process, to a template. Each
 * `freshDatabase()` then clones the template instead of replaying the SQL —
 * `dumpDataDir`/`loadDataDir` for PGlite, `CREATE DATABASE … TEMPLATE` for real
 * Postgres. Every test still starts from the same empty migrated state, so the
 * isolation that makes these tests worth anything is unchanged.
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
import { pgDb, type Db } from "../../src/server/db";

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

/**
 * The migrated template, built once per test process. `dumpDataDir` must run
 * before the instance is closed (PGlite refuses to dump a closed database), so
 * the template stays open for the life of the process and every test loads a
 * copy of the tarball instead.
 */
let pgliteTemplate: Promise<Blob> | null = null;

function pgliteTemplateData(): Promise<Blob> {
  pgliteTemplate ??= (async () => {
    const pg = new PGlite();
    await pg.exec(await migrationSql());
    return pg.dumpDataDir("none");
  })();
  return pgliteTemplate;
}

/**
 * Loaded copies, oldest first. Each holds the whole data directory in memory,
 * so old ones are closed rather than left for the garbage collector: a full
 * suite otherwise runs the process out of memory. Tests hold at most two.
 */
const pgliteLive: PGlite[] = [];

async function freshPgliteDatabase(): Promise<TestDatabase> {
  // A copy of the migrated template, not a re-run of the migration.
  const pg = new PGlite({ loadDataDir: await pgliteTemplateData() });
  pgliteLive.push(pg);
  while (pgliteLive.length > 3) {
    await pgliteLive.shift()!.close();
  }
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
const PROCESS_ID = `${process.pid}_${randomBytes(3).toString("hex")}`;
const TEMPLATE_DB = `saas_tmpl_${PROCESS_ID}`;
const APP_PASSWORD = createHash("sha256").update(`app-user-password:${ADMIN_URL}`).digest("hex").slice(0, 32);

// The suite opens one pool per test and does not close them per test, so
// idle clients must go back quickly: CI's Postgres allows 100 connections
// and the suite is already past that ("sorry, too many clients already" when
// the concurrency test asked for its parallel connections).
const idle = { idleTimeoutMillis: 100 };

/** A pool for the admin URL, optionally against another database. */
function adminPool(database?: string, max = 1): Pool {
  const url = new URL(ADMIN_URL);
  return new Pool({
    host: url.hostname,
    port: Number(url.port || 5432),
    database: database ?? decodeURIComponent(url.pathname.replace(/^\//, "")),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    max,
    ...idle,
  });
}

/** Every database this process handed out, oldest first, so old ones can go. */
const handedOut: { name: string; db: Db }[] = [];
/** Monotonic: the list above shrinks, so it cannot name the databases. */
let handedOutCount = 0;

/**
 * The migrated template database, built once per test process.
 *
 * A template database must have no other sessions when it is cloned, so the
 * migration pool is fully closed before the first clone.
 */
let templateSetup: Promise<void> | null = null;

function postgresTemplate(): Promise<void> {
  templateSetup ??= (async () => {
    const admin = adminPool();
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

      // The migration creates the role too, but it must exist (and be able to
      // log in) before the migration's grants can name it.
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
      // `with (force)` also drops a template left behind by a killed run.
      await admin.query(`drop database if exists ${TEMPLATE_DB} with (force)`);
      await admin.query(`create database ${TEMPLATE_DB}`);
    } finally {
      await admin.end();
    }

    const migrating = adminPool(TEMPLATE_DB);
    try {
      await migrating.query(await migrationSql());
    } finally {
      await migrating.end();
    }
  })();
  return templateSetup;
}

async function freshPostgresDatabase(): Promise<TestDatabase> {
  await postgresTemplate();

  handedOutCount += 1;
  const name = `saas_t_${PROCESS_ID}_${handedOutCount}`;
  const admin = adminPool();
  try {
    await admin.query(`create database ${name} template ${TEMPLATE_DB}`);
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
    database: name,
    user: "app_user",
    password: APP_PASSWORD,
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
    database: name,
    user: decodeURIComponent(ownerUrl.username),
    password: decodeURIComponent(ownerUrl.password),
    max: 2,
    ...idle,
  });

  handedOut.push({ name, db });
  // Tests run one after another and hold at most a couple of databases at a
  // time, so anything older than the last three is finished with. Closing the
  // pool first lets the database be dropped.
  while (handedOut.length > 3) {
    const retired = handedOut.shift()!;
    await retired.db.close();
    const cleanup = adminPool();
    try {
      await cleanup.query(`drop database if exists ${retired.name} with (force)`);
    } finally {
      await cleanup.end();
    }
  }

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
