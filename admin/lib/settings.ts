import { ADMIN_ROLES, publishSetting, readSettingForAdmin, recordCheck, rollbackSetting, settingHistory, settingsAuditTrail, hasRecentPassingCheck, type AdminActor, type AdminSettingView } from "@shared/server/settings/store";
import type { CheckKind } from "@shared/server/settings/registry";
import { keyRing, secretIsOrphaned, type KeyRing } from "@shared/server/settings/crypto";
import { SETTINGS, SETTING_KEYS, settingDefinition, type SettingKey } from "@shared/server/settings/registry";
import { resolveEmailConfig, resolveSetting } from "@shared/server/settings/resolve";
import { adminDb } from "./db";

export type SettingListRow = {
  key: SettingKey;
  label: string;
  group: "brand" | "email";
  scope: string;
  kind: string;
  description: string;
  dangerous: boolean;
  requiredInProduction: boolean;
  source: string;
  version: number | null;
  display: string;
  isSecret: boolean;
  set: boolean;
};

/**
 * A production-required key with no value refuses to resolve. The admin has to
 * be able to see and fix that, so the list shows the refusal instead of 500ing.
 */
async function resolveSafe(key: SettingKey) {
  try {
    return await resolveSetting(key, { db: adminDb, env: process.env, cache: false });
  } catch (error) {
    return {
      key,
      value: null,
      source: "unset" as const,
      version: null,
      error: error instanceof Error ? error.message : "could not resolve",
    };
  }
}

export function adminRing(): KeyRing | null {
  return keyRing(process.env);
}

export function keyConfigured(): boolean {
  return Boolean(process.env.SETTINGS_ENCRYPTION_KEY?.trim());
}

/** Masked, grouped list. A secret never leaves the database except as last4. */
export async function listSettings(actor: AdminActor): Promise<SettingListRow[]> {
  const ring = adminRing();
  const rows: SettingListRow[] = [];
  for (const key of SETTING_KEYS) {
    const definition = settingDefinition(key);
    if (definition.scope === "secret") {
      const raw = ring ? await readSettingForAdmin(adminDb, { actor, key, ring, verifyWith: adminDb }) : null;
      const view = raw?.kind === "secret" ? raw : null;
      rows.push({
        key,
        label: definition.label,
        group: definition.group,
        scope: definition.scope,
        kind: definition.kind,
        description: definition.description,
        dangerous: definition.dangerous,
        requiredInProduction: definition.requiredInProduction,
        source: view?.set ? "database" : "unset",
        version: view?.version ?? null,
        display: view?.set ? `•••• ${view.last4 ?? ""}` : "not set",
        isSecret: true,
        set: Boolean(view?.set),
      });
      continue;
    }
    const resolved = await resolveSafe(key);
    const display =
      "error" in resolved && resolved.error
        ? resolved.error
        : resolved.value === null || resolved.value === ""
        ? "not set"
        : typeof resolved.value === "boolean"
          ? resolved.value
            ? "on"
            : "off"
          : String(resolved.value);
    rows.push({
      key,
      label: definition.label,
      group: definition.group,
      scope: definition.scope,
      kind: definition.kind,
      description: definition.description,
      dangerous: definition.dangerous,
      requiredInProduction: definition.requiredInProduction,
      source: resolved.source,
      version: resolved.version ?? null,
      display,
      isSecret: false,
      set: resolved.value !== null && resolved.value !== "",
    });
  }
  return rows;
}

export async function settingDetail(actor: AdminActor, key: SettingKey) {
  const definition = settingDefinition(key);
  const ring = adminRing();
  let current: AdminSettingView | null = null;
  let resolved: Awaited<ReturnType<typeof resolveSafe>> | null = null;
  if (definition.scope === "secret") {
    if (ring) current = await readSettingForAdmin(adminDb, { actor, key, ring, verifyWith: adminDb });
  } else {
    resolved = await resolveSafe(key);
  }
  const history = (await settingHistory(adminDb, key)).map((row) => ({
    version: row.version,
    at: String(row.created_at),
    reason: row.reason,
    // A secret's history shows the fact, never the value or its ciphertext.
    display: row.is_secret
      ? `[encrypted secret v${row.version}]`
      : formatValue(row.value),
    isSecret: Boolean(row.is_secret),
  }));
  const recentCheck = definition.check
    ? await hasRecentPassingCheck(adminDb, key, definition.check).catch(() => false)
    : false;
  return { definition, current, resolved, history, recentCheck, ring };
}

export function formatValue(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export async function publish(actor: AdminActor, input: { key: SettingKey; raw: string; reason: string; confirm: boolean }) {
  const definition = settingDefinition(input.key);
  const value: unknown =
    definition.kind === "boolean" ? input.raw === "true" : input.raw;
  return adminDb.transaction(async (tx) => {
    const result = await publishSetting(tx, {
      actor,
      key: input.key,
      value,
      reason: input.reason,
      confirm: input.confirm,
      ring: adminRing(),
    });
    await tx.query(`insert into admin_events (admin_user_id, action, detail) values ($1, 'setting_publish', $2)`, [
      actor.adminUserId,
      `${input.key} v${result.version}`,
    ]);
    return result;
  });
}

export async function rollback(actor: AdminActor, key: SettingKey, toVersion: number) {
  return adminDb.transaction(async (tx) => {
    const result = await rollbackSetting(tx, { actor, key, toVersion });
    await tx.query(`insert into admin_events (admin_user_id, action, detail) values ($1, 'setting_rollback', $2)`, [
      actor.adminUserId,
      `${key} to v${toVersion} as v${result.version}`,
    ]);
    return result;
  });
}

export async function recordSettingCheck(
  actor: AdminActor,
  input: { key: SettingKey; kind: CheckKind; ok: boolean; detail: string },
) {
  return adminDb.transaction(async (tx) => {
    await recordCheck(tx, input);
    await tx.query(`insert into admin_events (admin_user_id, action, detail) values ($1, $2, $3)`, [
      actor.adminUserId,
      "check",
      `${input.key} ${input.kind} ${input.ok ? "passed" : "failed"}: ${input.detail.slice(0, 200)}`,
    ]);
  });
}

export async function emailRuntime() {
  return resolveEmailConfig({ db: adminDb, env: process.env, ring: adminRing(), cache: false });
}

export function senderDomainOf(from: string): string {
  const at = from.lastIndexOf("@");
  return at === -1 ? "" : from.slice(at + 1).replace(/>.*$/, "").trim();
}

export async function orphanedSecrets(ring: KeyRing | null): Promise<string[]> {
  if (!ring) return [];
  const rows = await adminDb.query<{ key: string; value: string }>(
    `select a.key, v.value from platform_settings_active a
       join platform_setting_versions v on v.key = a.key and v.version = a.version
      where v.is_secret`,
  );
  return rows.filter((row) => secretIsOrphaned(row.value, ring)).map((row) => row.key);
}

export async function auditTrail() {
  return settingsAuditTrail(adminDb, 50);
}

export async function recentChecks(key: SettingKey, kind: CheckKind) {
  return hasRecentPassingCheck(adminDb, key, kind);
}

export type CheckRow = { key: string; kind: string; ok: boolean; detail: string; ran_at: string | Date };

export async function recentCheckRows(limit = 10): Promise<CheckRow[]> {
  return adminDb.query<CheckRow>(
    `select key, kind, ok, detail, ran_at from platform_setting_checks order by ran_at desc limit $1`,
    [limit],
  );
}

export { ADMIN_ROLES, SETTINGS };
