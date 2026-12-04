/**
 * Publishing, rollback and the permission rule for platform settings.
 *
 * Nothing here is reachable from the product app's HTTP surface: settings writes
 * belong to the admin app, and the product role has no INSERT/UPDATE grant on
 * these tables at all (db/migrations/0006). The step-3 admin API will call these
 * functions; step 2 exercises them through the tests.
 *
 * Every write is append-only: a new version row, then the active pointer, then
 * an audit row, in one transaction. There is no UPDATE on a version anywhere.
 */

import type { Db, Tx } from "../db";
import { ForbiddenError } from "../errors";
import { decryptSecret, encryptSecret, SettingsKeyError, type KeyRing, keyRing } from "./crypto";
import {
  isSettingKey,
  parseSettingValue,
  SETTINGS,
  settingDefinition,
  type CheckKind,
  type SettingKey,
  type SettingValue,
} from "./registry";

export const ADMIN_ROLES = ["owner", "support", "finance", "viewer"] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

/**
 * The actor is an admin session, not a product user. `adminUserId` must be a row
 * in `admin_users` and `sessionTokenHash` a live row in `admin_sessions`: a
 * product business owner — even one with 2FA — has neither, and every settings
 * function refuses them (checked below, not only in the UI).
 */
export type AdminActor = {
  adminUserId: string;
  sessionTokenHash: string;
  role: AdminRole;
  /** Null until the admin has enrolled TOTP. Settings refuse a null. */
  totpEnrolledAt: string | null;
};

/** A cheap shape check for screens; the database decides in assert below. */
export function canUsePlatformSettings(actor: AdminActor): boolean {
  return actor.role === "owner" && Boolean(actor.totpEnrolledAt);
}

type AdminSessionState = {
  admin_user_id: string;
  role: string;
  totp_enrolled_at: string | Date | null;
  expires_at: string | Date;
  idle_expires_at: string | Date;
  revoked_at: string | Date | null;
  totp_verified_at: string | Date | null;
  disabled_at: string | Date | null;
};

async function adminSession(db: Db | Tx, actor: AdminActor): Promise<AdminSessionState | null> {
  const rows = await db.query<AdminSessionState>(
    `select a.id as admin_user_id, a.role, a.totp_enrolled_at, a.disabled_at,
            s.expires_at, s.idle_expires_at, s.revoked_at, s.totp_verified_at
       from admin_users a
       join admin_sessions s on s.admin_user_id = a.id
      where a.id = $1 and s.token_hash = $2`,
    [actor.adminUserId, actor.sessionTokenHash],
  );
  return rows[0] ?? null;
}

function at(value: string | Date | null): number | null {
  if (!value) return null;
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

/**
 * Owner only, with 2FA enrolled *and verified for this admin session*, inside a
 * live admin session. Every failure names the rule, never a value.
 */
export async function assertPlatformSettingsOwner(db: Db | Tx, actor: AdminActor): Promise<void> {
  const session = await adminSession(db, actor);
  if (!session) {
    throw new ForbiddenError("Only an admin session can use platform settings");
  }
  if (session.disabled_at) throw new ForbiddenError("This admin account is disabled");
  if (session.revoked_at) throw new ForbiddenError("This admin session was revoked");

  const now = Date.now();
  const expires = at(session.expires_at);
  const idle = at(session.idle_expires_at);
  if ((expires !== null && expires <= now) || (idle !== null && idle <= now)) {
    throw new ForbiddenError("This admin session expired; sign in again");
  }
  if (!at(session.totp_verified_at)) {
    throw new ForbiddenError("This admin session did not verify two-factor authentication");
  }
  if (!session.totp_enrolled_at) {
    throw new ForbiddenError("The admin has not enrolled two-factor authentication");
  }
  if (session.role !== "owner") {
    throw new ForbiddenError("Only an owner can use platform settings");
  }
}

export type ActiveSettingRow = {
  key: string;
  version: number;
  value: unknown;
  is_secret: boolean;
  created_at: string | Date;
};

export async function activeSettingRow(db: Db | Tx, key: string): Promise<ActiveSettingRow | null> {
  const rows = await db.query<ActiveSettingRow>(
    `select v.key, v.version, v.value, v.is_secret, v.created_at
       from platform_settings_active a
       join platform_setting_versions v on v.key = a.key and v.version = a.version
      where a.key = $1`,
    [key],
  );
  return rows[0] ?? null;
}

export async function activeVersion(db: Db | Tx, key: string): Promise<number | null> {
  const row = await activeSettingRow(db, key);
  return row ? Number(row.version) : null;
}

export type SettingHistoryRow = {
  version: number;
  value: unknown;
  is_secret: boolean;
  reason: string;
  previous_version: number | null;
  created_by_admin: string | null;
  created_at: string | Date;
};

/** Last N versions, newest first. Secret values are replaced by their ciphertext kind. */
export async function settingHistory(
  db: Db | Tx,
  key: SettingKey,
  limit = 20,
): Promise<SettingHistoryRow[]> {
  return db.query<SettingHistoryRow>(
    `select version, value, is_secret, reason, previous_version, created_by_admin, created_at
       from platform_setting_versions
      where key = $1
      order by version desc
      limit $2`,
    [key, limit],
  );
}

function requireReason(reason: unknown): string {
  if (typeof reason !== "string" || reason.trim().length < 5) {
    throw new Error("A reason of at least 5 characters is required for every settings change");
  }
  return reason.trim();
}

export type PublishInput = {
  actor: AdminActor;
  key: string;
  value: unknown;
  reason: string;
  /** Required for a dangerous setting: the operator confirms the change. */
  confirm?: boolean;
  /** Injected in tests; normally the environment's key ring. */
  ring?: KeyRing | null;
};

/**
 * Publish one value as a new version.
 *
 * Order of checks matters: permission first (so an unauthorised caller learns
 * nothing about the value), then shape, then the dangerous-setting check, then
 * the write. Every failure throws before the transaction writes anything.
 */
export async function publishSetting(tx: Tx, input: PublishInput): Promise<{ version: number }> {
  await assertPlatformSettingsOwner(tx, input.actor);
  if (!isSettingKey(input.key)) throw new Error("Unknown setting key");
  const definition = SETTINGS[input.key];
  const reason = requireReason(input.reason);
  const parsed = parseSettingValue(input.key, input.value);

  let stored: SettingValue = parsed;
  if (definition.scope === "secret") {
    const ring = input.ring === undefined ? keyRing() : input.ring;
    if (!ring) {
      throw new SettingsKeyError(
        "SETTINGS_ENCRYPTION_KEY is not set, so a secret cannot be stored; set it in the environment first",
      );
    }
    stored = encryptSecret(String(parsed), ring, input.key);
  }

  if (definition.dangerous) {
    if (input.confirm !== true) {
      throw new Error(`${input.key} is a dangerous setting and needs an explicit confirmation`);
    }
    if (!definition.check) throw new Error(`${input.key} is dangerous but has no check configured`);
    const passed = await hasRecentPassingCheck(tx, input.key, definition.check);
    if (!passed) {
      throw new Error(
        `${input.key} cannot be published without a passing ${definition.check} check in the last 24 hours`,
      );
    }
  }

  const previous = await activeVersion(tx, input.key);
  const rows = await tx.query<{ version: number }>(
    `select coalesce(max(version), 0) + 1 as version
       from platform_setting_versions
      where key = $1`,
    [input.key],
  );
  const version = Number(rows[0]?.version ?? 1);

  await tx.query(
    `insert into platform_setting_versions
       (key, version, value, is_secret, created_by_admin, reason, previous_version)
     values ($1, $2, $3::jsonb, $4, $5, $6, $7)`,
    [
      input.key,
      version,
      JSON.stringify(stored),
      definition.scope === "secret",
      input.actor.adminUserId,
      reason,
      previous,
    ],
  );

  await tx.query(
    `insert into platform_settings_active (key, version, updated_at)
     values ($1, $2, now())
     on conflict (key) do update set version = excluded.version, updated_at = now()`,
    [input.key, version],
  );

  await tx.query(
    `insert into platform_setting_audit
       (key, version, previous_version, action, value_kind, actor_admin, reason)
     values ($1, $2, $3, 'publish', $4, $5, $6)`,
    [input.key, version, previous, definition.scope, input.actor.adminUserId, reason],
  );

  return { version };
}

export type RollbackInput = {
  actor: AdminActor;
  key: string;
  toVersion: number;
  reason?: string;
};

/**
 * Rollback is a publish of an earlier value, never a pointer move: history must
 * keep showing what happened and when. The default reason names the version.
 */
export async function rollbackSetting(tx: Tx, input: RollbackInput): Promise<{ version: number }> {
  await assertPlatformSettingsOwner(tx, input.actor);
  if (!isSettingKey(input.key)) throw new Error("Unknown setting key");
  const reason = input.reason?.trim()
    ? requireReason(input.reason)
    : `rollback of v${input.toVersion}`;

  const target = await tx.query<{ value: unknown; is_secret: boolean }>(
    `select value, is_secret from platform_setting_versions where key = $1 and version = $2`,
    [input.key, input.toVersion],
  );
  if (!target[0]) throw new Error(`No version ${input.toVersion} of ${input.key}`);

  const previous = await activeVersion(tx, input.key);
  const rows = await tx.query<{ version: number }>(
    `select coalesce(max(version), 0) + 1 as version
       from platform_setting_versions
      where key = $1`,
    [input.key],
  );
  const version = Number(rows[0]?.version ?? 1);

  await tx.query(
    `insert into platform_setting_versions
       (key, version, value, is_secret, created_by_admin, reason, previous_version)
     values ($1, $2, $3::jsonb, $4, $5, $6, $7)`,
    [input.key, version, JSON.stringify(target[0].value), target[0].is_secret, input.actor.adminUserId, reason, previous],
  );
  await tx.query(
    `insert into platform_settings_active (key, version, updated_at)
     values ($1, $2, now())
     on conflict (key) do update set version = excluded.version, updated_at = now()`,
    [input.key, version],
  );
  await tx.query(
    `insert into platform_setting_audit
       (key, version, previous_version, action, value_kind, actor_admin, reason)
     values ($1, $2, $3, 'rollback', $4, $5, $6)`,
    [input.key, version, previous, SETTINGS[input.key].scope, input.actor.adminUserId, reason],
  );

  return { version };
}

export async function recordCheck(
  tx: Tx,
  input: { key: string; kind: CheckKind; ok: boolean; detail?: string | null; ranBy?: string | null },
): Promise<void> {
  if (!isSettingKey(input.key)) throw new Error("Unknown setting key");
  await tx.query(
    `insert into platform_setting_checks (key, kind, ok, detail, ran_by_admin)
     values ($1, $2, $3, $4, $5)`,
    [input.key, input.kind, input.ok, input.detail ?? null, input.ranBy ?? null],
  );
}

export async function hasRecentPassingCheck(
  db: Db | Tx,
  key: string,
  kind: CheckKind,
  maxAgeHours = 24,
): Promise<boolean> {
  const rows = await db.query<{ ok: boolean }>(
    `select ok from platform_setting_checks
      where key = $1 and kind = $2 and ran_at > now() - ($3 || ' hours')::interval
      order by ran_at desc
      limit 1`,
    [key, kind, String(maxAgeHours)],
  );
  return rows[0]?.ok === true;
}

/**
 * What the admin UI may show for one setting. A secret comes back as
 * `{ set, last4 }` and nothing else: the plaintext never leaves the process that
 * needs it, and there is no "reveal" path to add later by accident.
 */
export type AdminSettingView =
  | { key: SettingKey; kind: "value"; value: SettingValue; version: number | null; source: "database" }
  | { key: SettingKey; kind: "secret"; set: boolean; last4: string | null; version: number | null };

export async function readSettingForAdmin(
  db: Db | Tx,
  input: {
    actor: AdminActor;
    key: SettingKey;
    ring?: KeyRing | null;
    /**
     * The admin connection that verifies the session. Defaults to `db` (the
     * admin app reads and verifies on its own `admin_app` connection); the
     * product's `app_user` has no grant on the admin tables and is not an admin.
     */
    verifyWith?: Db | Tx;
  },
): Promise<AdminSettingView> {
  await assertPlatformSettingsOwner(input.verifyWith ?? db, input.actor);
  const row = await activeSettingRow(db, input.key);
  if (!row) {
    return SETTINGS[input.key].scope === "secret"
      ? { key: input.key, kind: "secret", set: false, last4: null, version: null }
      : { key: input.key, kind: "value", value: SETTINGS[input.key].defaultValue ?? "", version: null, source: "database" };
  }
  if (SETTINGS[input.key].scope === "secret") {
    const ring = input.ring === undefined ? keyRing() : input.ring;
    let last4: string | null = null;
    if (ring) {
      try {
        const plaintext = decryptSecret(String(row.value), ring, input.key);
        last4 = plaintext.slice(-4);
      } catch {
        last4 = null;
      }
    }
    return { key: input.key, kind: "secret", set: true, last4, version: Number(row.version) };
  }
  return {
    key: input.key,
    kind: "value",
    value: parseSettingValue(input.key, row.value),
    version: Number(row.version),
    source: "database",
  };
}

/** Audit rows for the settings screen. Values are not here by design. */
export async function settingsAuditTrail(
  db: Db | Tx,
  limit = 50,
): Promise<
  { key: string; version: number; previous_version: number | null; action: string; value_kind: string; actor_admin: string | null; reason: string; created_at: string | Date }[]
> {
  return db.query(
    `select key, version, previous_version, action, value_kind, actor_admin, reason, created_at
       from platform_setting_audit
      order by created_at desc
      limit $1`,
    [limit],
  );
}

/** Convenience for the admin app: the definition plus its current redacted view. */
export async function describeSetting(
  db: Db | Tx,
  actor: AdminActor,
  key: SettingKey,
  ring?: KeyRing | null,
  verifyWith?: Db | Tx,
) {
  await assertPlatformSettingsOwner(verifyWith ?? db, actor);
  return {
    definition: settingDefinition(key),
    current: await readSettingForAdmin(db, { actor, key, ring, verifyWith }),
  };
}
