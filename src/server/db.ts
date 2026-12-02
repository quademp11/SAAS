/**
 * Small database seam. The app runs on pg (Postgres); the tests run the same
 * SQL against PGlite, which is the real Postgres kernel compiled to WASM.
 *
 * Every tenant read/write goes through `withTenant`, which sets the
 * transaction-local `app.business_id` that the RLS policies read. Services
 * never accept a tenant id from a request body: they receive it in the
 * verified context built from the session.
 */

import { Pool, type PoolConfig } from "pg";

export type Row = Record<string, unknown>;

export interface Tx {
  query<T extends Row = Row>(text: string, values?: readonly unknown[]): Promise<T[]>;
}

export interface Db {
  query<T extends Row = Row>(text: string, values?: readonly unknown[]): Promise<T[]>;
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function pgDb(config: PoolConfig): Db {
  const pool = new Pool(config);

  return {
    async query<T extends Row>(text: string, values?: readonly unknown[]) {
      const result = await pool.query(text, values as unknown[] | undefined);
      return result.rows as T[];
    },
    async transaction<T>(fn: (tx: Tx) => Promise<T>) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const tx: Tx = {
          async query<R extends Row>(text: string, values?: readonly unknown[]) {
            const result = await client.query(text, values as unknown[] | undefined);
            return result.rows as R[];
          },
        };
        const value = await fn(tx);
        await client.query("commit");
        return value;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}

export type TenantContext = {
  businessId: string;
  userId: string;
};

/** Open a transaction scoped to one business and one user. */
export async function withTenant<T>(db: Db, context: TenantContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('app.business_id', $1, true)", [context.businessId]);
    await tx.query("select set_config('app.user_id', $1, true)", [context.userId]);
    return fn(tx);
  });
}

/** Open a transaction scoped to one user only (signup, sessions, account edits). */
export async function withUser<T>(db: Db, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('app.user_id', $1, true)", [userId]);
    return fn(tx);
  });
}
