/**
 * Run the test suite against its own throwaway PostgreSQL cluster.
 *
 *   bun run test:pg              # all tests, on a temporary real server
 *   bun run test:pg tests/rls.test.ts
 *
 * The cluster lives in the system temp directory on a free loopback port, is
 * created for this run, and is stopped and deleted afterwards. Nothing touches
 * the development cluster in `.devdb/`: role passwords are cluster-wide, so a
 * suite that rotated `app_user`'s password against the development server
 * would break the running app (it used to, and this script is the fix).
 *
 * With TEST_DATABASE_URL already set the script runs against that instead —
 * CI uses its service container, which is equally throwaway.
 */

import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function runTests(databaseUrl, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["test", ...args], {
      stdio: "inherit",
      env: { ...process.env, TEST_DATABASE_URL: databaseUrl },
    });
    child.on("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
}

const args = process.argv.slice(2);
const supplied = process.env.TEST_DATABASE_URL?.trim();

if (supplied) {
  console.log(`test:pg — using TEST_DATABASE_URL (must be a throwaway cluster)`);
  process.exit(await runTests(supplied, args));
}

const { default: EmbeddedPostgres } = await import("embedded-postgres");

const dataDir = await mkdtemp(path.join(os.tmpdir(), "saas-test-pg-"));
const port = await freePort();
const password = `test-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;

const postgres = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: "postgres",
  password,
  port,
  persistent: true,
  autoRehydrateSymlinks: true,
  onLog: () => {},
});

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  try {
    await postgres.stop();
  } catch {
    // already stopped
  }
  await rm(dataDir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    await stop();
    process.exit(1);
  });
}

let code = 1;
try {
  console.log("test:pg — initialising a throwaway PostgreSQL cluster (first run takes a few seconds)");
  await postgres.initialise();
  await postgres.start();

  const client = postgres.getPgClient();
  await client.connect();
  try {
    await client.query("create database saas_test");
  } finally {
    await client.end();
  }

  console.log(`test:pg — PostgreSQL 17 on 127.0.0.1:${port}; it is deleted when the suite ends`);
  code = await runTests(`postgres://postgres:${password}@127.0.0.1:${port}/saas_test`, args);
} catch (error) {
  console.error(`test:pg failed to start the throwaway cluster: ${error.message}`);
  code = 1;
} finally {
  await stop();
}

process.exit(code);
