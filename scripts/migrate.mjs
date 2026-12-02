/**
 * Migration runner. Connects with DATABASE_URL (the owner/migrator role, never
 * app_user) and applies db/migrations/*.sql in filename order, each in its own
 * transaction, recording what ran in schema_migrations.
 *
 *   DATABASE_URL=postgres://... bun run db:migrate
 */

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";

const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error("DATABASE_URL is required (use the migrator role, not app_user).");
  process.exit(1);
}

const pool = new Pool({ connectionString: url, max: 1 });
const dir = path.join(process.cwd(), "db", "migrations");

try {
  await pool.query(`
    create table if not exists schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    )
  `);

  const applied = new Set((await pool.query("select name from schema_migrations")).rows.map((row) => row.name));
  const files = (await readdir(dir)).filter((file) => file.endsWith(".sql")).sort();
  let count = 0;

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = await readFile(path.join(dir, file), "utf8");
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(sql);
      await client.query("insert into schema_migrations (name) values ($1)", [file]);
      await client.query("commit");
      count += 1;
      console.log(`applied ${file}`);
    } catch (error) {
      await client.query("rollback");
      throw new Error(`${file}: ${error.message}`);
    } finally {
      client.release();
    }
  }

  console.log(count === 0 ? "database is up to date" : `applied ${count} migration(s)`);
} catch (error) {
  console.error(`migration failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
