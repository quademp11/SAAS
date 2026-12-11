/**
 * Dev-server smoke test.
 *
 *   bun run test:dev
 *
 * Starts `next dev`, waits for /login, and checks that /login answers 200 and
 * that an API route does not answer 500. This guards a whole class of failure:
 * one Node-only import reaching the edge bundle of the instrumentation hook
 * made every dev route answer 500 with "Can't resolve 'fs'" while the
 * production build still passed.
 *
 * Needs a migrated database (run `bun run dev:db` first, as CI does).
 * Exits 1 on failure and prints the last lines of the dev server log.
 */

import { spawn } from "node:child_process";
import path from "node:path";

const PORT = Number(process.env.DEV_SMOKE_PORT ?? 3210);
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = process.cwd();
const NEXT = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");

const log = [];
const child = spawn(process.execPath, [NEXT, "dev", "--hostname", "127.0.0.1", "--port", String(PORT)], {
  cwd: ROOT,
  env: { ...process.env, NODE_ENV: "development" },
  stdio: ["ignore", "pipe", "pipe"],
});
child.stdout.on("data", (chunk) => log.push(String(chunk)));
child.stderr.on("data", (chunk) => log.push(String(chunk)));

function fail(message) {
  console.error(`\ndev smoke test failed: ${message}\n`);
  console.error(log.join("").split("\n").slice(-60).join("\n"));
  stop();
  process.exit(1);
}

let stopped = false;
function stop() {
  if (stopped) return;
  stopped = true;
  try {
    child.kill("SIGTERM");
  } catch {
    // already gone
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function status(url) {
  try {
    const response = await fetch(url, { redirect: "manual" });
    return response.status;
  } catch {
    return 0;
  }
}

const deadline = Date.now() + 120_000;
let login = 0;
while (Date.now() < deadline) {
  login = await status(`${BASE}/login`);
  if (login === 200) break;
  if (child.exitCode !== null) fail(`next dev exited with code ${child.exitCode}`);
  await sleep(1000);
}

if (login !== 200) fail(`/login did not answer 200 within 120s (last status ${login})`);

const api = await status(`${BASE}/api/auth/session`);
if (api === 500) fail("/api/auth/session answered 500");
if (api === 0) fail("/api/auth/session did not answer");

console.log(`dev smoke test passed: /login ${login}, /api/auth/session ${api}`);
stop();
process.exit(0);
