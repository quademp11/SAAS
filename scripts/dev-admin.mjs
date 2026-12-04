/**
 * One command for a working local admin app.
 *
 *   bun run dev:admin
 *   bun run dev:admin -- --email you@example.com
 *
 * It starts (or reuses) the development database exactly as `bun run dev:db`
 * does, gives `admin_app` its development password, writes `admin/.env.local`
 * with the admin DSN, an encryption key and the local outbox, creates the first
 * admin if there is none, and prints the password, TOTP secret and URL once.
 *
 * The values it prints are development-only and stay on loopback. Running it
 * again does not create a second admin: use `bun run admin:recover` from the
 * admin folder for an existing account.
 */

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "pg";

const ROOT = path.resolve(import.meta.dirname, "..");
const ADMIN_DIR = path.join(ROOT, "admin");
const BUN = process.execPath;
const PORT = Number(process.env.DEV_DB_PORT ?? 5432);
const DB_NAME = process.env.DEV_DB_NAME ?? "saas_dev";

const OWNER_PASSWORD = "dev-only-owner-password";
const APP_PASSWORD = "dev-only-app-password";
const ADMIN_PASSWORD = "dev-only-admin-password";

const OWNER_URL = `postgres://saas_owner:${OWNER_PASSWORD}@127.0.0.1:${PORT}/${DB_NAME}`;
const ADMIN_URL = `postgres://admin_app:${ADMIN_PASSWORD}@127.0.0.1:${PORT}/${DB_NAME}`;

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback) => {
  const index = args.indexOf(name);
  return index === -1 ? fallback : args[index + 1] ?? fallback;
};

const email = (value("--email", "owner@admin.local") ?? "").trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error("Pass --email you@example.com");
  process.exit(1);
}

function run(step, command, env = {}) {
  const result = spawnSync(BUN, command, {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  if (result.status !== 0) {
    console.error(`\n${step} failed (exit ${result.status}).`);
    process.exit(1);
  }
}

if (!flag("--skip-db")) {
  console.log("Step 1/4 — development database");
  run("starting the development database", ["scripts/dev-db.mjs"]);
}

console.log("\nStep 2/4 — the admin_app database role");
run("giving admin_app a development login", ["scripts/bootstrap-role.mjs"], {
  DATABASE_URL: OWNER_URL,
  APP_DB_PASSWORD: APP_PASSWORD,
  ADMIN_APP_PASSWORD: ADMIN_PASSWORD,
});

console.log("\nStep 3/4 — admin/.env.local");
const envFile = path.join(ADMIN_DIR, ".env.local");
let existing = "";
try {
  existing = await readFile(envFile, "utf8");
} catch {
  existing = "";
}
const existingKey = existing
  .split(/\r?\n/)
  .find((line) => line.startsWith("SETTINGS_ENCRYPTION_KEY="))
  ?.slice("SETTINGS_ENCRYPTION_KEY=".length)
  .trim();
const key = existingKey || randomBytes(32).toString("base64");
const wanted = {
  ADMIN_DATABASE_URL: ADMIN_URL,
  SETTINGS_ENCRYPTION_KEY: key,
  EMAIL_PROVIDER: "outbox",
  EMAIL_SANDBOX: "1",
  EMAIL_OUTBOX_DIR: path.join(ADMIN_DIR, ".dev-outbox").replace(/\\/g, "/"),
};
const lines = existing ? existing.split(/\r?\n/) : [];
const kept = lines.filter((line) => {
  const name = line.split("=")[0]?.trim();
  return !(name && name in wanted) && line.trim() !== "";
});
while (kept.length > 0 && kept[kept.length - 1] === "") kept.pop();
const header = kept.length > 0 ? [] : ["# Written by `bun run dev:admin`. Development values only."];
await writeFile(
  envFile,
  [...header, ...kept, ...(kept.length > 0 ? [""] : []), ...Object.entries(wanted).map(([k, v]) => `${k}=${v}`), ""].join("\n"),
  "utf8",
);
console.log(`wrote ${path.relative(ROOT, envFile)} (the encryption key is kept across runs)`);

console.log("\nStep 4/4 — the first admin");
const client = new Client({ connectionString: ADMIN_URL, connectionTimeoutMillis: 5000 });
let adminCount = 0;
try {
  await client.connect();
  const rows = await client.query("select count(*)::int as count from admin_users");
  adminCount = Number(rows.rows[0]?.count ?? 0);
} finally {
  await client.end();
}

if (adminCount === 0) {
  run("creating the first admin", ["admin/scripts/bootstrap-admin.mjs", "--email", email], {
    ADMIN_DATABASE_URL: ADMIN_URL,
  });
} else {
  console.log("An admin account already exists, so no new one was created.");
  console.log("Use `cd admin && bun run admin:recover -- --email <address> --reset-password` if you need back in.");
}

const rule = "-".repeat(68);
console.log(`
${rule}
Admin app is ready.

  Admin URL      http://127.0.0.1:3200
  Start it       cd admin && bun run dev
  Database       ${ADMIN_URL}
  Key file       admin/.env.local (development values, never commit)

The password and TOTP secret are printed once, above, when the account is
created. Add the otpauth:// URI to an authenticator app before signing in.
${rule}
`);
