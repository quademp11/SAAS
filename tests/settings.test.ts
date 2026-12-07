/**
 * Platform settings: the registry, encrypted secrets, versions, rollback, the
 * resolution order, the permission rule and the audit trail.
 *
 * The write path runs on the `platform` connection (the admin app stand-in);
 * the read path runs on `db` (`app_user`), exactly as the product app does.
 * An actor must be a live `admin_sessions` row: a product user is refused even
 * when they own a business and have 2FA enabled.
 */

import { describe, expect, test , setDefaultTimeout } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import type { Db, Tx } from "../src/server/db";
import { brand as staticBrand } from "../src/lib/brand";
import { ForbiddenError } from "../src/server/errors";
import { emailConfigProblems } from "../src/server/email/policy";
import {
  decryptSecret,
  encryptSecret,
  ENCRYPTION_KEY_ENV,
  keyRing,
  reencryptSecret,
  secretIsOrphaned,
  SettingsKeyError,
  type KeyRing,
} from "../src/server/settings/crypto";
import {
  SETTINGS,
  parseSettingValue,
  type SettingKey,
} from "../src/server/settings/registry";
import {
  activeSettingRow,
  canUsePlatformSettings,
  publishSetting,
  readSettingForAdmin,
  recordCheck,
  rollbackSetting,
  settingsAuditTrail,
  settingHistory,
  type AdminActor,
  type AdminRole,
} from "../src/server/settings/store";
import {
  invalidActiveSettings,
  resetSettingsCache,
  resolveBrand,
  resolveEmailConfig,
  resolveSecret,
  resolveSetting,
  settingsProblems,
} from "../src/server/settings/resolve";
import { freshDatabase } from "./support/db";

// Bun applies the default timeout per test file, and a migrated PGlite database
// takes 5–9 seconds on a slow machine (the slowest measured test was 7.5s), past
// Bun’s 5s default. 30s keeps plain `bun test` reliable without hiding a hang.
setDefaultTimeout(30_000);

const KEY_A = randomBytes(32).toString("base64");
const KEY_B = randomBytes(32).toString("base64");
const RING_A = keyRing({ [ENCRYPTION_KEY_ENV]: KEY_A }) as KeyRing;
const RING_B = keyRing({
  [ENCRYPTION_KEY_ENV]: KEY_B,
  SETTINGS_ENCRYPTION_KEY_PREVIOUS: KEY_A,
}) as KeyRing;
const RING_C = keyRing({ [ENCRYPTION_KEY_ENV]: randomBytes(32).toString("base64") }) as KeyRing;

const FAKE_SECRET = "fake-provider-api-key-0123456789";
const ENV: Record<string, string | undefined> = { NODE_ENV: "test" };

/** A live admin session: the only kind of actor the settings engine accepts. */
async function seedAdmin(
  platform: Db,
  role: AdminRole = "owner",
  options: { enrolled?: boolean; expired?: boolean; verifiedTotp?: boolean; disabled?: boolean } = {},
): Promise<AdminActor> {
  const id = randomUUID();
  const tokenHash = randomBytes(24).toString("hex");
  await platform.transaction(async (tx) => {
    await tx.query(
      `insert into admin_users (id, email, password_hash, totp_secret, totp_enrolled_at, role, disabled_at)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        `${id}@admin.test`,
        "scrypt$unused-in-this-suite",
        "JBSWY3DPEHPK3PXP",
        options.enrolled === false ? null : new Date(),
        role,
        options.disabled ? new Date() : null,
      ],
    );
    await tx.query(
      `insert into admin_sessions
         (admin_user_id, token_hash, expires_at, idle_expires_at, totp_verified_at)
       values ($1, $2, now() + $3::interval, now() + interval '30 minutes', $4)`,
      [
        id,
        tokenHash,
        options.expired ? "-1 minute" : "8 hours",
        options.verifiedTotp === false ? null : new Date(),
      ],
    );
  });
  return {
    adminUserId: id,
    sessionTokenHash: tokenHash,
    role,
    totpEnrolledAt: options.enrolled === false ? null : "2026-12-01T00:00:00Z",
  };
}

const publish = async (
  platform: Db,
  key: string,
  value: unknown,
  options: {
    actor?: AdminActor;
    reason?: string;
    confirm?: boolean;
    ring?: KeyRing | null;
  } = {},
) => {
  const actor = options.actor ?? (await seedAdmin(platform));
  return platform.transaction((tx: Tx) =>
    publishSetting(tx, {
      actor,
      key,
      value,
      reason: options.reason ?? "test publish",
      confirm: options.confirm,
      ring: options.ring === undefined ? RING_A : options.ring,
    }),
  );
};

async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
}

describe("the registry", () => {
  test("accepts the documented default for every key", () => {
    for (const key of Object.keys(SETTINGS) as SettingKey[]) {
      const value = SETTINGS[key].defaultValue;
      if (value === null) continue; // a secret starts unset
      expect(parseSettingValue(key, value)).toEqual(value);
    }
  });

  test("rejects a value that does not match the key's shape", () => {
    const invalid: Partial<Record<SettingKey, unknown>> = {
      "brand.support_email": "not an address",
      "brand.email_from": "No Address <>",
      "brand.legal_entity": "",
      "brand.app_url": "http://insecure.example",
      "brand.auth_callback_url": "ftp://example.com/callback",
      "email.provider": "carrier-pigeon",
      "email.sandbox": "maybe",
      "email.api_key": "short",
    };
    for (const [key, value] of Object.entries(invalid)) {
      expect(() => parseSettingValue(key as SettingKey, value)).toThrow();
    }
  });
});

describe("resolution order", () => {
  test("the database wins, then the environment, then the default", async () => {
    const { db, platform } = await freshDatabase();
    resetSettingsCache();

    const env = { ...ENV, NEXT_PUBLIC_SUPPORT_EMAIL: "from-env@example.test" };
    expect((await resolveSetting("brand.support_email", { db, env })).source).toBe("environment");

    await publish(platform, "brand.support_email", "from-db@example.test");
    const resolved = await resolveSetting("brand.support_email", { db, env, cache: false });
    expect(resolved).toMatchObject({ value: "from-db@example.test", source: "database", version: 1 });

    await publish(platform, "brand.support_email", "from-db-v2@example.test");
    expect((await resolveSetting("brand.support_email", { db, env, cache: false })).value).toBe(
      "from-db-v2@example.test",
    );
  });

  test("falls back when the active version no longer validates, and says so", async () => {
    const { db, platform } = await freshDatabase();
    resetSettingsCache();
    await platform.transaction(async (tx) => {
      await tx.query(
        `insert into platform_setting_versions (key, version, value, reason) values ($1, 1, $2::jsonb, $3)`,
        ["brand.support_email", JSON.stringify("not-an-email"), "a value from an older build"],
      );
      await tx.query(`insert into platform_settings_active (key, version) values ($1, 1)`, [
        "brand.support_email",
      ]);
    });

    const env = { ...ENV, NEXT_PUBLIC_SUPPORT_EMAIL: "safe@example.test" };
    const resolved = await resolveSetting("brand.support_email", { db, env, cache: false });
    expect(resolved).toMatchObject({ value: "safe@example.test", source: "environment" });
    expect(await invalidActiveSettings({ db })).toEqual(["brand.support_email v1"]);
  });

  test("a production-required setting never falls back to the development placeholder", async () => {
    const { db } = await freshDatabase();
    resetSettingsCache();
    const message = await rejection(
      resolveSetting("brand.legal_entity", { db, env: { NODE_ENV: "production" }, cache: false }),
    );
    expect(message).toContain("brand.legal_entity is required in production");
  });
});

describe("secrets", () => {
  test("are stored as ciphertext and never returned by a generic read", async () => {
    const { db, platform } = await freshDatabase();
    const actor = await seedAdmin(platform);
    await publish(platform, "email.api_key", FAKE_SECRET);

    const row = await activeSettingRow(db, "email.api_key");
    expect(row?.is_secret).toBe(true);
    expect(String(row?.value)).not.toContain(FAKE_SECRET);
    expect(String(row?.value).startsWith("v1.")).toBe(true);

    const message = await rejection(resolveSetting("email.api_key", { db, env: ENV, cache: false }));
    expect(message).toContain("resolveSecret");

    const admin = await readSettingForAdmin(db, { verifyWith: platform, actor, key: "email.api_key", ring: RING_A });
    expect(admin).toEqual({
      key: "email.api_key",
      kind: "secret",
      set: true,
      last4: FAKE_SECRET.slice(-4),
      version: 1,
    });
    expect(JSON.stringify(admin)).not.toContain(FAKE_SECRET);

    const secret = await resolveSecret("email.api_key", { db, env: ENV, ring: RING_A });
    expect(secret).toMatchObject({ value: FAKE_SECRET, source: "database", version: 1 });
  });

  test("never appear in a log line, an error or the audit trail", async () => {
    const { db, platform } = await freshDatabase();
    const actor = await seedAdmin(platform);
    const written: string[] = [];
    const original = { log: console.log, error: console.error, warn: console.warn, info: console.info };
    const capture = (...args: unknown[]) => {
      written.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
    };
    console.log = capture;
    console.error = capture;
    console.warn = capture;
    console.info = capture;
    try {
      await publish(platform, "email.api_key", FAKE_SECRET);
      await resolveSecret("email.api_key", { db, env: ENV, ring: RING_A });
      await readSettingForAdmin(db, { verifyWith: platform, actor, key: "email.api_key", ring: RING_A });
      await settingHistory(platform, "email.api_key");
    } finally {
      console.log = original.log;
      console.error = original.error;
      console.warn = original.warn;
      console.info = original.info;
    }

    const audit = JSON.stringify(await settingsAuditTrail(platform));
    const history = JSON.stringify(await settingHistory(platform, "email.api_key"));
    const invalid = await rejection(publish(platform, "email.api_key", "short"));

    expect(written.join("\n")).not.toContain(FAKE_SECRET);
    expect(audit).not.toContain(FAKE_SECRET);
    expect(history).not.toContain(FAKE_SECRET);
    expect(invalid).toContain("email.api_key");
    expect(invalid).not.toContain("short");
  });

  test("refuse to decrypt with the wrong key, even after tampering", () => {
    const payload = encryptSecret(FAKE_SECRET, RING_A, "email.api_key");
    expect(() => decryptSecret(payload, RING_C, "email.api_key")).toThrow(SettingsKeyError);
    const tampered = payload.split(".");
    tampered[3] = Buffer.from("another value entirely").toString("base64url");
    expect(() => decryptSecret(tampered.join("."), RING_A, "email.api_key")).toThrow(SettingsKeyError);
    // A ciphertext moved to another setting fails too: the AAD binds it.
    expect(() => decryptSecret(payload, RING_A, "brand.support_email")).toThrow(SettingsKeyError);
  });

  test("survive a key rotation through the previous key", async () => {
    const { db, platform } = await freshDatabase();
    await publish(platform, "email.api_key", FAKE_SECRET, { ring: RING_A });

    // Rotation step 2: the new key is current, the old one previous.
    expect(await resolveSecret("email.api_key", { db, env: ENV, ring: RING_B })).toMatchObject({
      value: FAKE_SECRET,
    });

    const row = await activeSettingRow(db, "email.api_key");
    const payload = String(row?.value);
    expect(secretIsOrphaned(payload, RING_B)).toBe(false);
    expect(secretIsOrphaned(payload, RING_C)).toBe(true);

    // Step 3: re-encrypt with the new key, then it needs only that key.
    const rotated = reencryptSecret(payload, RING_B, "email.api_key") as string;
    expect(rotated).not.toBe(payload);
    expect(decryptSecret(rotated, RING_B, "email.api_key")).toBe(FAKE_SECRET);
    expect(secretIsOrphaned(rotated, keyRing({ [ENCRYPTION_KEY_ENV]: KEY_B }) as KeyRing)).toBe(false);
    expect(reencryptSecret(rotated, RING_B, "email.api_key")).toBeNull();
  });
});

describe("versions, rollback and audit", () => {
  test("publishing appends a version, moves the pointer and writes the audit row", async () => {
    const { db, platform } = await freshDatabase();
    const actor = await seedAdmin(platform);
    const first = await publish(platform, "brand.support_email", "one@example.test", { actor });
    const second = await publish(platform, "brand.support_email", "two@example.test", { actor });

    expect(first.version).toBe(1);
    expect(second.version).toBe(2);
    expect(await settingHistory(platform, "brand.support_email")).toHaveLength(2);

    const audit = await settingsAuditTrail(platform);
    expect(audit[0]).toMatchObject({ key: "brand.support_email", version: 2, action: "publish", value_kind: "public" });
    expect(audit[0]?.actor_admin).toBe(actor.adminUserId);
    expect(JSON.stringify(audit)).not.toContain("two@example.test");
    expect((await resolveSetting("brand.support_email", { db, env: ENV, cache: false })).value).toBe(
      "two@example.test",
    );
  });

  test("rollback is one call, publishes the old value as a new version and keeps history", async () => {
    const { db, platform } = await freshDatabase();
    const actor = await seedAdmin(platform);
    await publish(platform, "brand.support_email", "one@example.test", { actor });
    await publish(platform, "brand.support_email", "two@example.test", { actor });

    const rolled = await platform.transaction((tx) =>
      rollbackSetting(tx, { actor, key: "brand.support_email", toVersion: 1 }),
    );
    expect(rolled.version).toBe(3);
    expect(await resolveSetting("brand.support_email", { db, env: ENV, cache: false })).toMatchObject({
      value: "one@example.test",
      version: 3,
    });

    const history = await settingHistory(platform, "brand.support_email");
    expect(history.map((row) => row.version)).toEqual([3, 2, 1]);
    expect(history[0]?.reason).toBe("rollback of v1");
    expect((await settingsAuditTrail(platform))[0]).toMatchObject({
      action: "rollback",
      version: 3,
      previous_version: 2,
    });
  });

  test("history is append-only, and the product role cannot write it", async () => {
    const { db, platform } = await freshDatabase();
    await publish(platform, "brand.support_email", "one@example.test");

    const updated = await rejection(
      platform.query(`update platform_setting_versions set value = '"x"' where version = 1`),
    );
    expect(updated).toContain("append-only");

    const inserted = await rejection(
      db.query(
        `insert into platform_setting_versions (key, version, value, reason) values ('brand.support_email', 9, '"x"', 'from the product app')`,
      ),
    );
    expect(inserted).toContain("permission denied");
    expect((await rejection(db.query(`update platform_settings_active set version = 1`)))).toContain(
      "permission denied",
    );
    expect((await rejection(db.query(`delete from platform_setting_versions`)))).toContain("permission denied");
  });
});

describe("dangerous settings", () => {
  test("need a confirmation and a passing check before they publish", async () => {
    const { platform } = await freshDatabase();
    const url = "https://app.example.test";

    expect(await rejection(publish(platform, "brand.app_url", url))).toContain("explicit confirmation");
    expect(await rejection(publish(platform, "brand.app_url", url, { confirm: true }))).toContain(
      "brand.urls_reachable",
    );

    await platform.transaction((tx) =>
      recordCheck(tx, { key: "brand.app_url", kind: "brand.urls_reachable", ok: false, detail: "HTTP 502" }),
    );
    expect(await rejection(publish(platform, "brand.app_url", url, { confirm: true }))).toContain(
      "brand.urls_reachable",
    );

    await platform.transaction((tx) =>
      recordCheck(tx, { key: "brand.app_url", kind: "brand.urls_reachable", ok: true, detail: "HTTP 200" }),
    );
    const published = await publish(platform, "brand.app_url", url, { confirm: true });
    expect(published.version).toBe(1);
  });
});

describe("the permission rule", () => {
  test("is owner-only, with two-factor enrolled, for every role", async () => {
    const { platform } = await freshDatabase();
    for (const role of ["owner", "support", "finance", "viewer"] as AdminRole[]) {
      expect(canUsePlatformSettings(await seedAdmin(platform, role))).toBe(role === "owner");
    }
    expect(canUsePlatformSettings(await seedAdmin(platform, "owner", { enrolled: false }))).toBe(false);
    expect(canUsePlatformSettings(await seedAdmin(platform))).toBe(true);
  });

  test("refuses support, finance, viewer, an unenrolled owner and an expired session", async () => {
    const { platform } = await freshDatabase();
    const actors = [
      await seedAdmin(platform, "support"),
      await seedAdmin(platform, "finance"),
      await seedAdmin(platform, "viewer"),
      await seedAdmin(platform, "owner", { enrolled: false }),
      await seedAdmin(platform, "owner", { verifiedTotp: false }),
      await seedAdmin(platform, "owner", { expired: true }),
      await seedAdmin(platform, "owner", { disabled: true }),
    ];
    for (const actor of actors) {
      const message = await rejection(publish(platform, "brand.support_email", "one@example.test", { actor }));
      expect(message).toMatch(/owner|admin/i);
      expect(
        await rejection(readSettingForAdmin(platform, { actor, key: "brand.support_email" })),
      ).toMatch(/owner|admin/i);
    }
  });

  test("a product business owner with 2FA cannot publish, roll back or read a secret", async () => {
    const { db, platform } = await freshDatabase();
    await publish(platform, "email.api_key", FAKE_SECRET);

    // A product user who owns a business and has 2FA enabled — everything a
    // product-side "owner" can have — plus a forged admin session token.
    const userId = randomUUID();
    const businessId = randomUUID();
    await platform.transaction(async (tx) => {
      await tx.query(
        `insert into users (id, email, password_hash, totp_secret, totp_enabled_at)
         values ($1, $2, 'scrypt$unused', 'JBSWY3DPEHPK3PXP', now())`,
        [userId, `${userId}@product.test`],
      );
      await tx.query(`insert into businesses (id, name, created_by) values ($1, 'Owner Co', $2)`, [
        businessId,
        userId,
      ]);
      await tx.query(`insert into memberships (business_id, user_id, role) values ($1, $2, 'owner')`, [
        businessId,
        userId,
      ]);
    });

    const productOwner: AdminActor = {
      adminUserId: userId,
      sessionTokenHash: "forged-admin-session-token",
      role: "owner",
      totpEnrolledAt: "2026-12-01T00:00:00Z",
    };

    // The cheap shape check passes: only the database row may decide.
    expect(canUsePlatformSettings(productOwner)).toBe(true);

    for (const message of [
      await rejection(
        publish(platform, "brand.support_email", "attacker@example.test", { actor: productOwner }),
      ),
      await rejection(
        platform.transaction((tx) =>
          rollbackSetting(tx, { actor: productOwner, key: "brand.support_email", toVersion: 1 }),
        ),
      ),
      await rejection(readSettingForAdmin(db, { verifyWith: platform, actor: productOwner, key: "email.api_key", ring: RING_A })),
    ]) {
      expect(message).toContain("Only an admin session");
    }

    // The product app's own identity cannot write the settings tables either.
    expect(
      await rejection(
        db.query(
          `insert into admin_sessions (admin_user_id, token_hash, expires_at, idle_expires_at) values ($1, 'x', now(), now())`,
          [userId],
        ),
      ),
    ).toContain("permission denied");

    // Only after a real admin session exists do writes and secret reads work.
    const admin = await seedAdmin(platform);
    await publish(platform, "brand.support_email", "admin@example.test", { actor: admin });
    expect(
      await readSettingForAdmin(db, { verifyWith: platform, actor: admin, key: "email.api_key", ring: RING_A }),
    ).toMatchObject({ kind: "secret", set: true, last4: FAKE_SECRET.slice(-4) });
  });
});

describe("brand and email provider through the registry", () => {
  test("brand values resolve from the database over the environment", async () => {
    const { db, platform } = await freshDatabase();
    resetSettingsCache();
    await publish(platform, "brand.support_email", "help@acme.test");
    await publish(platform, "brand.legal_entity", "Acme Trading Ltd");

    const view = await resolveBrand({
      db,
      env: { ...ENV, NEXT_PUBLIC_SUPPORT_EMAIL: "ignored@example.test" },
    });
    expect(view).toMatchObject({
      supportEmail: "help@acme.test",
      legalName: "Acme Trading Ltd",
      // The registry default is the build-time value, whatever this process's
      // environment says; the environment is only the fallback in between.
      appUrl: staticBrand.urls.app,
    });
    expect(await resolveBrand({ db, env: ENV })).toMatchObject({ supportEmail: "help@acme.test" });
  });

  test("the email provider selection comes from the registry, not the environment", async () => {
    const { db, platform } = await freshDatabase();
    resetSettingsCache();
    await publish(platform, "email.provider", "postmark");
    await publish(platform, "email.sandbox", true);
    await publish(platform, "email.outbox_dir", "/tmp/outbox");

    const config = await resolveEmailConfig({
      db,
      env: { ...ENV, EMAIL_PROVIDER: "outbox" },
      ring: RING_A,
    });
    expect(config).toMatchObject({ provider: "postmark", sandbox: true, apiKeyPresent: false });
    expect(config.sources["email.provider"]).toBe("database");

    const problems = emailConfigProblems(config, { NODE_ENV: "production" });
    expect(problems.join(" ")).toContain("postmark");
    expect(problems.join(" ")).not.toContain(FAKE_SECRET);
  });

  test("the startup check reports a missing production value without a value", async () => {
    const { db } = await freshDatabase();
    resetSettingsCache();
    const problems = await settingsProblems({ db, env: { NODE_ENV: "production" }, ring: RING_A });
    expect(problems).toContain(
      "brand.support_email is required in production but has no database version or environment value",
    );
    expect(problems.join(" ")).not.toContain("example.com");
  });
});
