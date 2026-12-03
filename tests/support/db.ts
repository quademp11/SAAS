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
  /** Run raw SQL as the app role (still inside RLS). */
  exec(sql: string): Promise<void>;
  backend: "pglite" | "postgres";
};

export const realPostgres = Boolean(process.env.TEST_DATABASE_URL?.trim());

/** Every migration, in filename order, as one script. */
export async function migrationSql(): Promise<string> {
  const dir = path.join(process.cwd(), "db", "migrations");
  const files = (await readdir(dir)).filter((file) => file.endsWith(".sql")).sort();
  const parts: string[] = [];
  for (const file of files) parts.push(await readFile(path.join(dir, file), "utf8"));
  return parts.join("\n\n");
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

  return {
    pg,
    db: pgliteDb(pg),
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
 */
const ADMIN_URL = process.env.TEST_DATABASE_URL?.trim() ?? "";
const SCHEMA = `test_${process.pid}_${randomBytes(4).toString("hex")}`;
const APP_PASSWORD = createHash("sha256").update(`app-user-password:${ADMIN_URL}`).digest("hex").slice(0, 32);

async function freshPostgresDatabase(): Promise<TestDatabase> {
  const sql = await migrationSql();

  const admin = new Pool({ connectionString: ADMIN_URL, max: 1 });
  try {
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
  });

  const who = await db.query<{ current_user: string }>("select current_user");
  if (who[0]?.current_user !== "app_user") {
    await db.close();
    throw new Error(`Tests must run as app_user, connected as ${String(who[0]?.current_user)}`);
  }

  return {
    db,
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
