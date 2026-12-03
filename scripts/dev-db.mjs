/**
 * One command for a local development database.
 *
 *   bun run dev:db          start, migrate, create app_user, seed, print URLs
 *   bun run dev:db:stop     stop the database
 *   bun scripts/dev-db.mjs --status
 *   bun scripts/dev-db.mjs --reset
 *
 * Two backends, same result:
 *
 * - Docker installed: `docker-compose.dev.yml` runs postgres:17.
 * - No Docker (this is the path for a Windows machine with no database
 *   installed): a real PostgreSQL server binary bundled as a dev dependency
 *   (`embedded-postgres`) runs from .devdb/pgdata. It is DEV ONLY — it downloads
 *   official PostgreSQL binaries into node_modules and listens on loopback with
 *   fixed credentials. It is not the staging or production path.
 *
 * Both paths are Postgres 17, the same major version as staging and CI, and the
 * app always connects as the non-owner `app_user` with RLS forced.
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, open, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "pg";

const ROOT = process.cwd();
const BUN = process.execPath;
const PORT = Number(process.env.DEV_DB_PORT ?? 5432);
const DB_NAME = process.env.DEV_DB_NAME ?? "saas_dev";

/* Fixed, loopback-only, development-only credentials. */
const OWNER_USER = "saas_owner";
const OWNER_PASSWORD = "dev-only-owner-password";
const APP_USER = "app_user";
const APP_PASSWORD = "dev-only-app-password";
const CRON_SECRET = "dev-email-cron-secret";

const DEV_DIR = path.join(ROOT, ".devdb");
const OUTBOX_DIR = path.join(ROOT, ".outbox");
const LOG_FILE = path.join(DEV_DIR, "postgres.log");
const PID_FILE = path.join(DEV_DIR, "embedded.pid");
const ENV_FILE = path.join(ROOT, ".env.local");

const ADMIN_URL = `postgres://${OWNER_USER}:${OWNER_PASSWORD}@127.0.0.1:${PORT}/postgres`;
const OWNER_URL = `postgres://${OWNER_USER}:${OWNER_PASSWORD}@127.0.0.1:${PORT}/${DB_NAME}`;
const APP_URL = `postgres://${APP_USER}:${APP_PASSWORD}@127.0.0.1:${PORT}/${DB_NAME}`;

const mode = process.argv.includes("--embedded-serve")
  ? "serve"
  : process.argv.includes("--stop")
    ? "stop"
    : process.argv.includes("--status")
      ? "status"
      : process.argv.includes("--reset")
        ? "reset"
        : "start";

function fail(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

function dockerAvailable() {
  return spawnSync("docker", ["compose", "version"], { stdio: "ignore" }).status === 0;
}

function checkName(name) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) fail(`DEV_DB_NAME "${name}" is not a safe database name`);
  return name;
}

function run(args, env = {}) {
  const result = spawnSync(BUN, args, { cwd: ROOT, stdio: "inherit", env: { ...process.env, ...env } });
  if (result.status !== 0) fail(`${args.join(" ")} failed (exit ${result.status})`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForDb(url, seconds) {
  const deadline = Date.now() + seconds * 1000;
  let last = "";
  while (Date.now() < deadline) {
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 2000 });
    try {
      await client.connect();
      await client.query("select 1");
      await client.end();
      return;
    } catch (error) {
      last = error?.message ?? String(error);
      await client.end().catch(() => {});
      await sleep(500);
    }
  }
  fail(`the database at 127.0.0.1:${PORT} did not answer within ${seconds}s: ${last}`);
}

async function ensureDatabase() {
  const client = new Client({ connectionString: ADMIN_URL, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const found = await client.query("select 1 from pg_database where datname = $1", [DB_NAME]);
    if (found.rowCount === 0) await client.query(`create database "${checkName(DB_NAME)}"`);
  } finally {
    await client.end();
  }
}

/* ------------------------------------------------- embedded server process */

async function runningPid() {
  try {
    const pid = Number((await readFile(PID_FILE, "utf8")).trim());
    if (!Number.isInteger(pid) || pid <= 0) return null;
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

function killTree(pid) {
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // already gone
    }
  }
}

/** Hidden mode: keep a real PostgreSQL server alive under .devdb/pgdata. */
async function serveEmbedded() {
  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  await mkdir(DEV_DIR, { recursive: true });
  const dataDir = path.join(DEV_DIR, "pgdata");
  const fresh = !existsSync(path.join(dataDir, "PG_VERSION"));

  const postgres = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: OWNER_USER,
    password: OWNER_PASSWORD,
    port: PORT,
    persistent: true,
    autoRehydrateSymlinks: true,
    onLog: (line) => console.log(String(line).trim()),
  });

  if (fresh) {
    console.log("initialising a new PostgreSQL cluster in .devdb/pgdata (first run only)");
    await postgres.initialise();
  }
  await postgres.start();

  const client = postgres.getPgClient();
  await client.connect();
  try {
    const found = await client.query("select 1 from pg_database where datname = $1", [DB_NAME]);
    if (found.rowCount === 0) await client.query(`create database "${checkName(DB_NAME)}"`);
  } finally {
    await client.end();
  }

  await writeFile(PID_FILE, String(process.pid), "utf8");
  console.log(`embedded PostgreSQL listening on 127.0.0.1:${PORT} (development only)`);

  const shutdown = async () => {
    try {
      await postgres.stop();
    } catch {
      // best effort
    }
    await rm(PID_FILE, { force: true }).catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  // Keep the process (and therefore the server) alive until stopped.
  setInterval(() => {}, 1 << 30);
}

/* ------------------------------------------------------------------- .env */

async function writeEnvLocal() {
  const wanted = {
    DATABASE_URL: APP_URL,
    EMAIL_PROVIDER: "outbox",
    EMAIL_OUTBOX_DIR: OUTBOX_DIR.replace(/\\/g, "/"),
    EMAIL_CRON_SECRET: CRON_SECRET,
  };

  let existing = "";
  try {
    existing = await readFile(ENV_FILE, "utf8");
  } catch {
    existing = "";
  }

  const lines = existing ? existing.split(/\r?\n/) : [];
  const kept = lines.filter((line) => {
    const key = line.split("=")[0]?.trim();
    return !(key && key in wanted);
  });
  while (kept.length > 0 && kept[kept.length - 1] === "") kept.pop();

  const header = kept.some((line) => line.includes("Written by `bun run dev:db`"))
    ? []
    : ["# Written by `bun run dev:db`. Development values only; edit freely."];
  const block = Object.entries(wanted).map(([key, value]) => `${key}=${value}`);

  await writeFile(ENV_FILE, [...header, ...kept, ...(kept.length > 0 ? [""] : []), ...block, ""].join("\n"), "utf8");
}

function printUrls(mode) {
  const rule = "-".repeat(64);
  console.log(`
${rule}
Local development is ready (${mode}).

  App              http://127.0.0.1:3000        (start it with: bun run dev)
  Local email      http://127.0.0.1:3000/dev/outbox
  Database         ${APP_URL}
  Demo sign-in     demo@example.test / demo-password-1234
  Demo business    Demo Trading LLC (AED)

  Drain the email queue (verification and reset links):
  curl -X POST -H "x-email-cron-secret: ${CRON_SECRET}" \\
    http://127.0.0.1:3000/api/email/cron

  .env.local holds DATABASE_URL and the email settings, so \`bun run dev\` needs
  no extra variables. Stop the database with: bun run dev:db:stop
${rule}
`);
}

/* ------------------------------------------------------------------ start */

async function start() {
  await mkdir(DEV_DIR, { recursive: true });
  await mkdir(OUTBOX_DIR, { recursive: true });

  const docker = dockerAvailable();
  if (docker) {
    console.log("Docker found: starting the development database from docker-compose.dev.yml");
    const up = spawnSync(
      "docker",
      ["compose", "-f", "docker-compose.dev.yml", "up", "-d", "--wait", "db"],
      { cwd: ROOT, stdio: "inherit", env: { ...process.env, DEV_DB_PORT: String(PORT), DEV_DB_NAME: DB_NAME } },
    );
    if (up.status !== 0) fail("docker compose could not start the database. See the output above.");
    await waitForDb(ADMIN_URL, 60);
  } else {
    console.log("Docker not found: using the embedded PostgreSQL build (development only).");
    const pid = await runningPid();
    if (!pid) {
      const log = await open(LOG_FILE, "a");
      const child = spawn(BUN, [import.meta.filename, "--embedded-serve"], {
        cwd: ROOT,
        detached: true,
        stdio: ["ignore", log.fd, log.fd],
        env: { ...process.env, DEV_DB_PORT: String(PORT), DEV_DB_NAME: DB_NAME },
      });
      child.unref();
      await log.close();
      console.log(`starting PostgreSQL in the background (log: .devdb/postgres.log)`);
    } else {
      console.log(`reusing the embedded PostgreSQL already running (pid ${pid})`);
    }
    await waitForDb(ADMIN_URL, 120);
  }

  await ensureDatabase();

  console.log("\napplying migrations as the owner role");
  run(["scripts/migrate.mjs"], { DATABASE_URL: OWNER_URL });

  console.log("\ncreating the non-owner app_user login");
  run(["scripts/bootstrap-role.mjs"], { DATABASE_URL: OWNER_URL, APP_DB_PASSWORD: APP_PASSWORD });

  console.log("\nseeding the demo user and business");
  run(["scripts/seed-dev.mjs"], {
    DATABASE_URL: APP_URL,
    EMAIL_PROVIDER: "outbox",
    EMAIL_OUTBOX_DIR: OUTBOX_DIR,
  });

  await writeEnvLocal();
  printUrls(docker ? "Docker" : "embedded PostgreSQL");
}

async function stop() {
  const docker = dockerAvailable();
  if (docker) {
    const ps = spawnSync("docker", ["compose", "-f", "docker-compose.dev.yml", "ps", "-q", "db"], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, DEV_DB_PORT: String(PORT), DEV_DB_NAME: DB_NAME },
    });
    if ((ps.stdout ?? "").trim()) {
      const down = spawnSync("docker", ["compose", "-f", "docker-compose.dev.yml", "down"], {
        cwd: ROOT,
        stdio: "inherit",
        env: { ...process.env, DEV_DB_PORT: String(PORT), DEV_DB_NAME: DB_NAME },
      });
      if (down.status !== 0) fail("docker compose down failed");
      console.log("development database stopped (data kept in .devdb/docker)");
      return;
    }
  }

  const pid = await runningPid();
  if (!pid) {
    console.log("the development database is not running");
    return;
  }
  killTree(pid);
  await rm(PID_FILE, { force: true }).catch(() => {});
  console.log("development database stopped (data kept in .devdb/pgdata)");
}

async function status() {
  const docker = dockerAvailable();
  try {
    const client = new Client({ connectionString: ADMIN_URL, connectionTimeoutMillis: 1500 });
    await client.connect();
    const version = await client.query("select version()");
    await client.end();
    console.log(`running on 127.0.0.1:${PORT} — ${version.rows[0].version}`);
  } catch {
    console.log("not running");
    process.exitCode = 1;
    return;
  }
  const pid = await runningPid();
  console.log(docker ? "backend: Docker" : `backend: embedded PostgreSQL${pid ? ` (pid ${pid})` : ""}`);
}

async function reset() {
  await stop();
  await rm(path.join(DEV_DIR, "pgdata"), { recursive: true, force: true });
  await rm(path.join(DEV_DIR, "docker"), { recursive: true, force: true });
  await rm(LOG_FILE, { force: true });
  console.log("development data removed; starting a fresh database");
  await start();
}

try {
  if (mode === "serve") await serveEmbedded();
  else if (mode === "stop") await stop();
  else if (mode === "status") await status();
  else if (mode === "reset") await reset();
  else await start();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
