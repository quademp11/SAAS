/**
 * The runtime read path.
 *
 * Resolution order is fixed and tested: an active database version wins, then
 * the documented environment variable, then the registry default. A stored value
 * that no longer validates is treated as missing and reported, never served.
 *
 * The cache is keyed by (key, version), so publishing is a cache-key change: the
 * next request reads the new version without a purge race. A short TTL on the
 * version lookup keeps a warm process from querying per setting per request
 * while still noticing a publish within two seconds.
 *
 * Server-only. Importing this from a client component must fail loudly rather
 * than ship a bundle that expects a database.
 */

import { brand as staticBrand } from "@/lib/brand";
import { database } from "../database";
import type { Db } from "../db";
import { decryptSecret, keyRing, secretIsOrphaned, SettingsKeyError, type KeyRing } from "./crypto";
import {
  environmentValue,
  isSecretKey,
  isSettingKey,
  parseSettingValue,
  SETTINGS,
  type SettingKey,
  type SettingValue,
} from "./registry";
import { activeSettingRow } from "./store";
import { emailConfigProblems } from "../email/policy";

if (typeof window !== "undefined") {
  throw new Error("Platform settings can only be read on the server");
}

export type SettingSource = "database" | "environment" | "default";

export type Resolution<T> = {
  key: SettingKey;
  value: T;
  source: SettingSource;
  /** Active version when the value came from the database. */
  version: number | null;
};

export type SettingsOptions = {
  db?: Db;
  env?: Record<string, string | undefined>;
  /** Disable the process cache (tests that publish twice in one process). */
  cache?: boolean;
};

const VERSION_TTL_MS = 2000;

type Cached = { version: number | null; value: SettingValue | null; source: SettingSource; expires: number };
const cache = new Map<string, Cached>();

/** Test hook: forget every cached version. */
export function resetSettingsCache(): void {
  cache.clear();
}

/** Problems seen while resolving, for startup diagnostics. Never includes values. */
const lastProblems = new Map<string, string>();
export function settingsReadProblems(): string[] {
  return [...lastProblems.entries()].map(([key, problem]) => `${key}: ${problem}`);
}

async function dbRow(key: SettingKey, options: SettingsOptions) {
  try {
    // `database()` itself throws in production when DATABASE_URL is missing;
    // a build or prerender has no database and must fall back, not die here.
    const db = options.db ?? database();
    return await activeSettingRow(db, key);
  } catch (error) {
    lastProblems.set(key, `the settings table could not be read (${error instanceof Error ? error.name : "error"})`);
    return null;
  }
}

function fallback(key: SettingKey, env: Record<string, string | undefined>): Cached {
  const definition = SETTINGS[key];
  const fromEnv = environmentValue(key, env);
  if (fromEnv !== undefined) {
    try {
      return { version: null, value: parseSettingValue(key, fromEnv), source: "environment", expires: 0 };
    } catch {
      lastProblems.set(key, `${definition.fallbackEnv} is set but invalid`);
    }
  }
  return { version: null, value: definition.defaultValue, source: "default", expires: 0 };
}

/**
 * Resolve a non-secret setting. Secret keys are refused here: they have no
 * generic read path, only `resolveSecret`, which is called where the plaintext
 * is actually used.
 */
export async function resolveSetting(key: SettingKey, options: SettingsOptions = {}): Promise<Resolution<SettingValue | null>> {
  if (!isSettingKey(key)) throw new Error("Unknown setting key");
  if (isSecretKey(key)) throw new Error(`${key} is a secret; use resolveSecret`);
  const env = options.env ?? process.env;
  const now = Date.now();
  const cached = cache.get(key);
  if (options.cache !== false && cached && cached.expires > now) {
    return { key, value: cached.value, source: cached.source, version: cached.version };
  }

  const row = await dbRow(key, options);
  if (row) {
    try {
      const value = parseSettingValue(key, row.value);
      const entry: Cached = { version: Number(row.version), value, source: "database", expires: now + VERSION_TTL_MS };
      if (options.cache !== false) cache.set(key, entry);
      lastProblems.delete(key);
      return { key, value, source: "database", version: entry.version };
    } catch {
      // A stored value that no longer validates must not be served.
      lastProblems.set(key, `the active version ${row.version} is invalid and was ignored`);
    }
  }

  // A production-required setting must come from the database or the environment.
  // Serving the development placeholder instead would send real mail from an
  // example.com address, so refuse loudly rather than start on a placeholder.
  if (env.NODE_ENV === "production" && SETTINGS[key].requiredInProduction) {
    if (SETTINGS[key].fallbackEnv && !env[SETTINGS[key].fallbackEnv]?.trim()) {
      throw new Error(`${key} is required in production but has no database version or environment value`);
    }
  }

  const entry = fallback(key, env);
  if (options.cache !== false) cache.set(key, { ...entry, expires: now + VERSION_TTL_MS });
  return { key, value: entry.value, source: entry.source, version: entry.version };
}

/** Every setting with a database version that no longer validates. */
export async function invalidActiveSettings(options: SettingsOptions = {}): Promise<string[]> {
  const db = options.db ?? database();
  const rows = await db.query<{ key: string; version: number; value: unknown }>(
    `select v.key, v.version, v.value
       from platform_settings_active a
       join platform_setting_versions v on v.key = a.key and v.version = a.version`,
  );
  const bad: string[] = [];
  for (const row of rows) {
    if (!isSettingKey(row.key) || isSecretKey(row.key)) continue;
    try {
      parseSettingValue(row.key, row.value);
    } catch {
      bad.push(`${row.key} v${row.version}`);
    }
  }
  return bad;
}

export type SecretResolution = {
  key: SettingKey;
  value: string | null;
  source: SettingSource;
  version: number | null;
};

/**
 * The only function that returns a secret in plaintext, and only to the server
 * code that consumes it. Nothing here logs the value; decryption errors name the
 * key and the setting, never the payload.
 */
export async function resolveSecret(
  key: SettingKey,
  options: SettingsOptions & { ring?: KeyRing | null } = {},
): Promise<SecretResolution> {
  if (!isSettingKey(key) || !isSecretKey(key)) throw new Error(`${String(key)} is not a secret setting`);
  const env = options.env ?? process.env;
  const ring = options.ring === undefined ? keyRing(env) : options.ring;
  const row = await dbRow(key, options);

  if (row) {
    if (!ring) {
      throw new SettingsKeyError(`SETTINGS_ENCRYPTION_KEY is not set, so ${key} cannot be decrypted`);
    }
    const value = decryptSecret(String(row.value), ring, key);
    return { key, value, source: "database", version: Number(row.version) };
  }

  const fromEnv = env[SETTINGS[key].fallbackEnv ?? ""]?.trim();
  if (fromEnv) return { key, value: fromEnv, source: "environment", version: null };
  return { key, value: null, source: "default", version: null };
}

export type BrandView = {
  name: string;
  legalName: string;
  supportEmail: string;
  emailFrom: string;
  appUrl: string;
  authCallbackUrl: string;
  paddleWebhookUrl: string;
  /** Environment-only for now; the domain is not a registry setting. */
  domain: string;
};

/**
 * The brand as the server renders it: database, then environment, then default,
 * per value. Client components keep the build-time `brand` object; see
 * docs/platform-settings.md §6.3 and the pending item in docs/PROGRESS.md.
 */
let brandCache: { expires: number; view: BrandView } | null = null;

/** Test hook: forget the cached brand view. */
export function resetBrandCache(): void {
  brandCache = null;
}

export async function resolveBrand(options: SettingsOptions = {}): Promise<BrandView> {
  // Only the process-wide defaults are cached. A caller that supplies its own
  // db or env (tests, the admin app) gets a fresh read every time.
  const cacheable = !options.db && !options.env && options.cache !== false;
  if (cacheable && brandCache && brandCache.expires > Date.now()) return brandCache.view;

  const read = async (key: SettingKey) => String((await resolveSetting(key, options)).value);
  const [legalName, supportEmail, emailFrom, appUrl, authCallbackUrl, paddleWebhookUrl] = await Promise.all([
    read("brand.legal_entity"),
    read("brand.support_email"),
    read("brand.email_from"),
    read("brand.app_url"),
    read("brand.auth_callback_url"),
    read("brand.paddle_webhook_url"),
  ]);
  const view: BrandView = {
    name: staticBrand.name,
    legalName,
    supportEmail,
    emailFrom,
    appUrl,
    authCallbackUrl,
    paddleWebhookUrl,
    domain: staticBrand.domain,
  };
  if (cacheable) brandCache = { expires: Date.now() + 2000, view };
  return view;
}

export type EmailRuntimeConfig = {
  provider: string;
  sandbox: boolean;
  outboxDir: string;
  emailFrom: string;
  apiKeyPresent: boolean;
  sources: Partial<Record<SettingKey, SettingSource>>;
};

/** The email selection the provider and the startup checks both read. */
export async function resolveEmailConfig(
  options: SettingsOptions & { ring?: KeyRing | null } = {},
): Promise<EmailRuntimeConfig> {
  const provider = await resolveSetting("email.provider", options);
  const sandbox = await resolveSetting("email.sandbox", options);
  const outboxDir = await resolveSetting("email.outbox_dir", options);
  const emailFrom = await resolveSetting("brand.email_from", options);
  let apiKeyPresent = false;
  try {
    const secret = await resolveSecret("email.api_key", options);
    apiKeyPresent = Boolean(secret.value);
  } catch (error) {
    if (!(error instanceof SettingsKeyError)) throw error;
    // A missing application key is reported by the startup checks; the provider
    // configuration still resolves so the message can be specific.
    apiKeyPresent = false;
  }
  return {
    provider: String(provider.value ?? "outbox"),
    sandbox: providerBoolean(sandbox.value),
    outboxDir: String(outboxDir.value ?? ""),
    emailFrom: String(emailFrom.value ?? ""),
    apiKeyPresent,
    sources: {
      "email.provider": provider.source,
      "email.sandbox": sandbox.source,
      "email.outbox_dir": outboxDir.source,
      "brand.email_from": emailFrom.source,
    },
  };
}

function providerBoolean(value: SettingValue | null): boolean {
  return value === true || value === "true";
}

/**
 * Problems that must stop a production start, read through the registry rather
 * than from the environment alone. A database that cannot be read is not a
 * problem here: the env fallback is legitimate, and the startup warning covers
 * it separately.
 */
export async function settingsProblems(
  options: SettingsOptions & { ring?: KeyRing | null } = {},
): Promise<string[]> {
  const env = options.env ?? process.env;
  if (env.NODE_ENV !== "production") return [];
  const problems: string[] = [];

  for (const key of Object.keys(SETTINGS) as SettingKey[]) {
    if (!SETTINGS[key].requiredInProduction || isSecretKey(key)) continue;
    try {
      const resolved = await resolveSetting(key, { ...options, cache: false });
      if (resolved.value === null || resolved.value === "") {
        problems.push(`${key} is required in production but has no value`);
      }
    } catch (error) {
      problems.push(error instanceof Error ? error.message : `${key} could not be resolved`);
    }
  }

  const ring = options.ring === undefined ? keyRing(env) : options.ring;
  if (!ring) {
    problems.push("SETTINGS_ENCRYPTION_KEY is required in production to store and read secrets");
  } else {
    const db = options.db ?? database();
    try {
      const rows = await db.query<{ key: string; value: unknown }>(
        `select key, value from platform_setting_versions where is_secret = true`,
      );
      for (const row of rows) {
        if (secretIsOrphaned(String(row.value), ring)) {
          problems.push(`${row.key} is encrypted with a key that is neither current nor previous`);
        }
      }
    } catch {
      problems.push("stored secrets could not be checked against the encryption key");
    }
  }

  // The provider selection and the From address are settings now, so the prod
  // refusal judges the values the app will actually use. A required setting that
  // is missing is already a problem above; keep collecting rather than throwing
  // the whole list away on the first one.
  try {
    const email = await resolveEmailConfig({ ...options, ring });
    problems.push(
      ...emailConfigProblems(
        {
          provider: email.provider,
          sandbox: email.sandbox,
          outboxDir: email.outboxDir,
          apiKeyPresent: email.apiKeyPresent,
        },
        env,
      ),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "the email configuration could not be resolved";
    if (!problems.includes(message)) problems.push(message);
  }

  return problems;
}
