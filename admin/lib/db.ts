import { Pool } from "pg";
import type { Db } from "../../src/server/db";

/**
 * The admin app connects as `admin_app`: the only role with grants on the
 * settings tables, admin users and sessions. It never connects as app_user and
 * never as the owner.
 */
function connectionString(): string {
  const configured = process.env.ADMIN_DATABASE_URL?.trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === "production") {
    throw new Error("ADMIN_DATABASE_URL is required in production");
  }
  return "postgres://admin_app:dev-only-admin-password@127.0.0.1:5432/saas_dev";
}

let pool: Pool | null = null;

function getPool(): Pool {
  if (!pool) {
    pool = new Pool({
      connectionString: connectionString(),
      max: 5,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
    });
  }
  return pool;
}

export const adminDb: Db = {
  async query(text, values) {
    const result = await getPool().query(text, values as unknown[] | undefined);
    return result.rows as never[];
  },
  async transaction(fn) {
    const client = await getPool().connect();
    try {
      await client.query("begin");
      const value = await fn({
        async query(text, values) {
          const result = await client.query(text, values as unknown[] | undefined);
          return result.rows as never[];
        },
      });
      await client.query("commit");
      return value;
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      // Every path, including a failed BEGIN or ROLLBACK, returns the connection.
      client.release();
    }
  },
  async close() {
    if (pool) await pool.end();
    pool = null;
  },
};
