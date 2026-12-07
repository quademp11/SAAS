/**
 * The startup gate must still refuse a production server even though
 * `next build` skips it (src/instrumentation.ts skips ONLY the build phase).
 *
 * These tests call the same functions the server calls, with an explicit env,
 * so they do not depend on this machine's `.env.local`.
 */

import { describe, expect, test , setDefaultTimeout } from "bun:test";
import { assertProductionEnvironment, assertProductionSettings, EnvironmentError } from "../src/server/env";
import { settingsProblems } from "../src/server/settings/resolve";
import { encryptSecret, keyId } from "../src/server/settings/crypto";
import { freshDatabase } from "./support/db";
import { resetSettingsCache } from "../src/server/settings/resolve";

// Bun applies the default timeout per test file, and a migrated PGlite database
// takes 5–9 seconds on a slow machine (the slowest measured test was 7.5s), past
// Bun’s 5s default. 30s keeps plain `bun test` reliable without hiding a hang.
setDefaultTimeout(30_000);

const BRAND = {
  NEXT_PUBLIC_BRAND_DOMAIN: "ci.example.com",
  NEXT_PUBLIC_SUPPORT_EMAIL: "support@example.com",
  NEXT_PUBLIC_EMAIL_FROM: "no-reply@example.com",
  NEXT_PUBLIC_LEGAL_ENTITY: "CI Test Company Ltd",
  NEXT_PUBLIC_APP_URL: "https://ci.example.com",
  AUTH_CALLBACK_URL: "https://ci.example.com/api/auth/callback",
  PADDLE_WEBHOOK_URL: "https://ci.example.com/api/webhooks/paddle",
  DATABASE_URL: "postgres://app_user@127.0.0.1:5432/saas_dev",
};

const KEY = Buffer.alloc(32, 7).toString("base64");

function productionEnv(overrides: Record<string, string | undefined> = {}) {
  return { ...BRAND, NODE_ENV: "production", ...overrides } as Record<string, string | undefined>;
}

describe("production startup checks", () => {
  test("a production start without the encryption key is refused", async () => {
    const { platform } = await freshDatabase();
    resetSettingsCache();
    const problems = await settingsProblems({ db: platform, env: productionEnv(), ring: null });
    expect(problems.join("\n")).toContain("SETTINGS_ENCRYPTION_KEY is required in production");
  });

  test("a production start with a provider that cannot deliver is refused", async () => {
    const { platform } = await freshDatabase();
    resetSettingsCache();
    // The outbox is a file: a production server may not run on it.
    const problems = await settingsProblems({
      db: platform,
      env: productionEnv({
        EMAIL_PROVIDER: "outbox",
        EMAIL_SANDBOX: "0",
      }),
      ring: null,
    });
    expect(problems.join("\n")).toMatch(/outbox|deliver/i);
  });

  test("a secret encrypted with a key the ring does not hold is refused", async () => {
    const { platform } = await freshDatabase();
    resetSettingsCache();
    const otherKey = Buffer.alloc(32, 9).toString("base64");
    const otherId = keyId(Buffer.from(otherKey, "base64"));
    const payload = `v1.${otherId}.${Buffer.alloc(12, 1).toString("base64url")}.${Buffer.alloc(8, 2).toString("base64url")}.${Buffer.alloc(16, 3).toString("base64url")}`;
    await platform.query(
      `insert into platform_setting_versions (key, version, value, is_secret, reason)
       values ('email.api_key', 1, $1::jsonb, true, 'test orphan')`,
      [JSON.stringify(payload)],
    );

    const problems = await settingsProblems({ db: platform, env: productionEnv({ SETTINGS_ENCRYPTION_KEY: KEY }) });
    expect(problems.join("\n")).toContain("email.api_key is encrypted with a key");
  });

  test("a current-key secret is accepted, so the check is not simply always red", async () => {
    const { platform } = await freshDatabase();
    resetSettingsCache();
    const ring = {
      current: { id: keyId(Buffer.from(KEY, "base64")), key: Buffer.from(KEY, "base64") },
    };
    const payload = encryptSecret("fake-provider-key", ring, "email.api_key");
    await platform.query(
      `insert into platform_setting_versions (key, version, value, is_secret, reason)
       values ('email.api_key', 1, $1::jsonb, true, 'test current key')`,
      [JSON.stringify(payload)],
    );

    const problems = await settingsProblems({
      db: platform,
      env: productionEnv({ SETTINGS_ENCRYPTION_KEY: KEY, EMAIL_PROVIDER: "mock" }),
      ring,
    });
    expect(problems.filter((problem) => problem.includes("email.api_key"))).toEqual([]);
  });

  test("missing brand values are refused regardless of NEXT_PHASE", () => {
    const env = productionEnv({ NEXT_PHASE: "phase-production-build" });
    delete env.NEXT_PUBLIC_BRAND_DOMAIN;
    expect(() => assertProductionEnvironment(env as NodeJS.ProcessEnv)).toThrow(EnvironmentError);
  });

  test("the settings gate still runs outside the build phase", async () => {
    // No key, no provider: a runtime start must fail even though builds skip.
    const mutable = process.env as Record<string, string | undefined>;
    mutable.NEXT_PHASE = "phase-production-server";
    const previous = { NODE_ENV: mutable.NODE_ENV, SETTINGS_ENCRYPTION_KEY: mutable.SETTINGS_ENCRYPTION_KEY };
    mutable.NODE_ENV = "production";
    delete mutable.SETTINGS_ENCRYPTION_KEY;
    try {
      await expect(assertProductionSettings(productionEnv() as NodeJS.ProcessEnv)).rejects.toBeInstanceOf(
        EnvironmentError,
      );
    } finally {
      if (previous.NODE_ENV === undefined) delete mutable.NODE_ENV;
      else mutable.NODE_ENV = previous.NODE_ENV;
      if (previous.SETTINGS_ENCRYPTION_KEY !== undefined) {
        mutable.SETTINGS_ENCRYPTION_KEY = previous.SETTINGS_ENCRYPTION_KEY;
      }
      if (mutable.NEXT_PHASE === "phase-production-server") delete mutable.NEXT_PHASE;
    }
  });
});
