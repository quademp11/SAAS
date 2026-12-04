import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { isLoopbackHost, seedRefusal } from "../scripts/lib/seed-guard.mjs";

const LOOPBACK_URL = "postgres://app_user:pw@127.0.0.1:5432/saas_dev";

describe("the development seed guard", () => {
  test("refuses production, even on loopback and with the override", () => {
    expect(seedRefusal({ nodeEnv: "production", databaseUrl: LOOPBACK_URL })).toMatch(/production/);
    expect(
      seedRefusal({ nodeEnv: "production", databaseUrl: LOOPBACK_URL, allowRemote: true }),
    ).toMatch(/production/);
  });

  test("refuses a non-loopback database unless --allow-remote is passed", () => {
    const remote = "postgres://app_user:pw@db.staging.example.com:5432/saas_dev";
    expect(seedRefusal({ nodeEnv: "development", databaseUrl: remote })).toMatch(/non-loopback/);
    expect(seedRefusal({ nodeEnv: "development", databaseUrl: remote, allowRemote: true })).toBeNull();
  });

  test("allows a loopback database in development", () => {
    for (const url of [
      "postgres://app_user:pw@127.0.0.1:5432/saas_dev",
      "postgres://app_user:pw@localhost:5432/saas_dev",
      "postgres://app_user:pw@[::1]:5432/saas_dev",
      "postgres://app_user:pw@127.0.0.2:5432/saas_dev",
    ]) {
      expect(seedRefusal({ nodeEnv: undefined, databaseUrl: url })).toBeNull();
    }
  });

  test("refuses a missing or malformed connection string", () => {
    expect(seedRefusal({ databaseUrl: "" })).toMatch(/DATABASE_URL is required/);
    expect(seedRefusal({ databaseUrl: "not a url" })).toMatch(/not a valid connection string/);
  });

  test("classifies hosts correctly", () => {
    expect(isLoopbackHost("LOCALHOST")).toBe(true);
    expect(isLoopbackHost("127.0.0.1")).toBe(true);
    expect(isLoopbackHost("10.0.0.5")).toBe(false);
    expect(isLoopbackHost("localhost.example.com")).toBe(false);
  });
});

describe("the seed script itself", () => {
  test("exits non-zero in production before touching the database", () => {
    const script = path.join(process.cwd(), "scripts", "seed-dev.mjs");
    const result = spawnSync(process.execPath, [script], {
      env: { ...process.env, NODE_ENV: "production", DATABASE_URL: LOOPBACK_URL },
      encoding: "utf8",
      timeout: 20_000,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/production/);
  });

  test("exits non-zero for a remote database without the flag", () => {
    const script = path.join(process.cwd(), "scripts", "seed-dev.mjs");
    const result = spawnSync(process.execPath, [script], {
      env: {
        ...process.env,
        NODE_ENV: "development",
        DATABASE_URL: "postgres://app_user:pw@db.example.com:5432/saas_dev",
      },
      encoding: "utf8",
      timeout: 20_000,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/non-loopback/);
  });
});
