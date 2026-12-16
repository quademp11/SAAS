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
import { appendFile, mkdtemp, readdir, rm } from "node:fs/promises";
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

/**
 * One `bun test` process per test file.
 *
 * A single process running every file on real Postgres used to hang or die
 * with a segmentation fault part way through: each file opens pools it never
 * closes, and the process holds several database copies at once. One process
 * per file leaves each file a clean connection budget and a fresh template,
 * and makes the file that dies obvious in the log.
 */
/** A file that runs longer than this is stopped and reported as a failure. */
const FILE_TIMEOUT_MS = Number(process.env.TEST_FILE_TIMEOUT_MS ?? 10 * 60 * 1000);

/** The test process in flight, so a signal to this runner can stop it too. */
let running = null;

function runFile(databaseUrl, fileOrFiles) {
  const files = Array.isArray(fileOrFiles) ? fileOrFiles : [fileOrFiles];
  const label = files.join(", ");
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["test", ...files], {
      stdio: "inherit",
      env: { ...process.env, TEST_DATABASE_URL: databaseUrl },
    });
    running = child;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      console.error(
        `\ntest:pg — ${label} did not finish within ${Math.round(FILE_TIMEOUT_MS / 60_000)} minutes; stopping it.`,
      );
      child.kill("SIGKILL");
    }, FILE_TIMEOUT_MS);
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      if (running === child) running = null;
      resolve({ code: code ?? (signal ? 1 : 0), signal, timedOut });
    });
  });
}

/** Stop the file in flight before the cluster goes away under it. */
function stopRunningChild() {
  if (running) {
    running.kill("SIGKILL");
    running = null;
  }
}

/** Test files in a stable order. */
async function testFiles() {
  const dir = path.join(process.cwd(), "tests");
  const names = (await readdir(dir)).filter((name) => name.endsWith(".test.ts")).sort();
  return names.map((name) => path.join("tests", name));
}

/**
 * Bun 1.4.x crashes on Windows with `panic(main thread): Segmentation fault`,
 * usually after every test in the file passed. A crash is not a test failure,
 * so one retry in a fresh process is allowed — but every retry is counted and
 * printed as a warning, in the log and in the CI summary, so flakiness stays
 * visible. A normal test failure is never retried.
 */
function isCrash({ code, signal }) {
  return signal !== null || code === 139 || code === 134 || code === 3;
}

/** Run every file in its own process and fail loudly on a crash. */
async function runAll(databaseUrl) {
  const files = await testFiles();
  if (files.length === 0) {
    console.error("test:pg — no test files found in tests/");
    return 1;
  }

  let passed = 0;
  const retried = [];
  for (const file of files) {
    console.log(`\ntest:pg — ${file}`);
    let result = await runFile(databaseUrl, file);
    if (!result.timedOut && isCrash(result)) {
      console.warn(
        `\ntest:pg — WARNING: the test process for ${file} crashed (exit ${result.code}, signal ${result.signal ?? "none"}).` +
          " This is a Bun runtime fault, not a test failure. Retrying the file once in a new process.",
      );
      retried.push(file);
      result = await runFile(databaseUrl, file);
    }

    const { code, signal, timedOut } = result;
    if (timedOut) {
      console.error(`\ntest:pg — ${file} timed out; this is a failure, not a slow pass.`);
      return 1;
    }
    if (isCrash(result)) {
      console.error(`\ntest:pg — the test process for ${file} CRASHED twice (exit ${code}, signal ${signal ?? "none"}).`);
      console.error("test:pg — this is a crash, not a test failure: the suite cannot be trusted.");
      return 1;
    }
    if (code !== 0) {
      console.error(`\ntest:pg — ${file} failed (exit ${code}); stopping here.`);
      return code;
    }
    passed += 1;
  }

  if (retried.length > 0) {
    const message =
      `test:pg — WARNING: ${retried.length} file(s) crashed once inside Bun and passed on retry: ${retried.join(", ")}. ` +
      "A green run with retries means the runtime is flaky, not that the code is.";
    console.warn(`\n${message}`);
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (summary) {
      await appendFile(
        summary,
        `\n### Bun crash retries (flakiness warning)\n\n${retried.map((file) => `- ${file}`).join("\n")}\n\n${message}\n`,
      ).catch(() => {});
    }
  }

  console.log(`\ntest:pg — ${passed}/${files.length} files passed, one process each${retried.length ? `; ${retried.length} needed one retry after a Bun crash` : ""}.`);
  return 0;
}

const args = process.argv.slice(2);
const supplied = process.env.TEST_DATABASE_URL?.trim();

if (supplied) {
  console.log(`test:pg — using TEST_DATABASE_URL (must be a throwaway cluster)`);
  // With explicit files or flags, run them in one process as asked.
  if (args.length > 0) {
    const { code } = await runFile(supplied, args);
    process.exit(code);
  }
  process.exit(await runAll(supplied));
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
    // The child test process must die too: an orphan keeps its connections to
    // the cluster open, and the next run then fails against a server that is
    // still shutting down.
    stopRunningChild();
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
  const url = `postgres://postgres:${password}@127.0.0.1:${port}/saas_test`;
  if (args.length > 0) {
    code = (await runFile(url, args)).code;
  } else {
    code = await runAll(url);
  }
} catch (error) {
  console.error(`test:pg failed to start the throwaway cluster: ${error.message}`);
  code = 1;
} finally {
  await stop();
}

process.exit(code);
