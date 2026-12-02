/**
 * Tests run the real migration SQL against PGlite (Postgres compiled to WASM)
 * as the non-owner `app_user` role, so RLS policies, triggers and constraints
 * are exercised exactly as in production.
 */

import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Db } from "../../src/server/db";

export type TestDatabase = {
  db: Db;
  pg: PGlite;
  /** Run raw SQL as app_user (still inside RLS). */
  exec(sql: string): Promise<void>;
};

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

export async function freshDatabase(): Promise<TestDatabase> {
  const pg = new PGlite();
  const sql = await readFile(path.join(process.cwd(), "db", "migrations", "0001_foundation.sql"), "utf8");
  await pg.exec(sql);
  // Everything after this point runs as the app role, not the owner.
  await pg.exec("set role app_user");

  return {
    pg,
    db: pgliteDb(pg),
    async exec(statement: string) {
      await pg.exec(statement);
    },
  };
}
