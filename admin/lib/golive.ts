import { SETTINGS, SETTING_KEYS } from "@shared/server/settings/registry";
import { invalidActiveSettings, resolveSetting } from "@shared/server/settings/resolve";
import { hasRecentPassingCheck } from "@shared/server/settings/store";
import { adminDb } from "./db";
import { adminRing, keyConfigured, orphanedSecrets } from "./settings";

export type GoLiveItem = {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
};

/**
 * Every line is evidence the app can see in the database: no checkbox is
 * remembered for the operator, and a failure says what would make it pass.
 */
export async function goLiveChecklist(): Promise<GoLiveItem[]> {
  const items: GoLiveItem[] = [];
  const ring = adminRing();

  items.push({
    id: "key",
    label: "Settings encryption key is loaded",
    ok: keyConfigured(),
    detail: keyConfigured()
      ? "SETTINGS_ENCRYPTION_KEY is set in this process."
      : "Set SETTINGS_ENCRYPTION_KEY in the host's secret store and restart the admin app.",
  });

  const orphaned = await orphanedSecrets(ring).catch((error) => [`could not read secrets: ${error.message}`]);
  items.push({
    id: "secrets",
    label: "Every stored secret decrypts with the current key",
    ok: orphaned.length === 0,
    detail:
      orphaned.length === 0
        ? "No secret needs the previous key; the rotation can be finished."
        : `Needs the previous key or a re-entry: ${orphaned.join(", ")}.`,
  });

  const missing: string[] = [];
  for (const key of SETTING_KEYS) {
    if (!SETTINGS[key].requiredInProduction) continue;
    try {
      const resolved = await resolveSetting(key, { db: adminDb, env: process.env, cache: false });
      if (resolved.source !== "database" || resolved.value === null || resolved.value === "") {
        missing.push(`${key} (${resolved.source})`);
      }
    } catch (error) {
      missing.push(`${key} (${error instanceof Error ? error.message : "unresolved"})`);
    }
  }
  items.push({
    id: "production-values",
    label: "Production-required values are managed in the database",
    ok: missing.length === 0,
    detail:
      missing.length === 0
        ? "Every required value has an active database version."
        : `Still on the environment or the default: ${missing.join(", ")}.`,
  });

  const invalid = await invalidActiveSettings({ db: adminDb }).catch(() => ["could not check active versions"]);
  items.push({
    id: "valid",
    label: "No active version is invalid",
    ok: invalid.length === 0,
    detail: invalid.length === 0 ? "All active versions parse." : `Ignored: ${invalid.join(", ")}.`,
  });

  const urlKeys = ["brand.app_url", "brand.auth_callback_url", "brand.paddle_webhook_url"] as const;
  const urlResults = await Promise.all(
    urlKeys.map((key) => hasRecentPassingCheck(adminDb, key, "brand.urls_reachable").catch(() => false)),
  );
  items.push({
    id: "urls",
    label: "URLs answered a reachability check in the last 24 hours",
    ok: urlResults.every(Boolean),
    detail: urlResults.every(Boolean)
      ? "app, auth callback and webhook all passed."
      : "Run the URL check on the Checks screen; a dangerous publish also needs it.",
  });

  const emailPass = await hasRecentPassingCheck(
    adminDb,
    "email.provider",
    "email.provider_credentials",
  ).catch(() => false);
  items.push({
    id: "email-test",
    label: "A test email was accepted in the last 24 hours",
    ok: emailPass,
    detail: emailPass
      ? "The configured provider accepted a test message (the outbox records it as a file)."
      : "Send a test message from the Checks screen.",
  });

  const domainPass = await hasRecentPassingCheck(
    adminDb,
    "brand.email_from",
    "email.sender_domain",
  ).catch(() => false);
  items.push({
    id: "sender-domain",
    label: "Sender domain verified with a real provider",
    ok: domainPass,
    detail: domainPass
      ? "A provider confirmed the domain (this build cannot check DNS itself)."
      : "Not verified: the file outbox cannot prove a sending domain. A real provider is required.",
  });

  const admins = await adminDb.query<{ total: number; owners: number; unenrolled: number }>(
    `select count(*)::int as total,
            count(*) filter (where role = 'owner')::int as owners,
            count(*) filter (where totp_enrolled_at is null)::int as unenrolled
       from admin_users where disabled_at is null`,
  );
  const row = admins[0] ?? { total: 0, owners: 0, unenrolled: 0 };
  items.push({
    id: "admins",
    label: "An owner exists and every admin has TOTP enrolled",
    ok: Number(row.owners) > 0 && Number(row.unenrolled) === 0,
    detail:
      Number(row.owners) === 0
        ? "No active owner: run the bootstrap command."
        : Number(row.unenrolled) > 0
          ? `${row.unenrolled} admin(s) have not enrolled TOTP.`
          : `${row.owners} owner(s); all ${row.total} admin(s) enrolled.`,
  });

  return items;
}
