/**
 * The platform settings registry: the only place a key is defined.
 *
 * A key that is not here cannot be stored (store.ts refuses it), and every
 * stored value is validated on write *and* on read, so a row written by an older
 * build with a stricter rule cannot be served silently. The registry also
 * carries the metadata the admin screen and the go-live checklist need: which
 * values are safe to send to a browser, which are encrypted, which are required
 * in production, and which are dangerous enough to need a passing check and an
 * explicit confirmation before every publish.
 *
 * `DATABASE_URL` and `SETTINGS_ENCRYPTION_KEY` are deliberately absent: they are
 * how the app reaches settings at all, and they can never be stored here.
 */

import { brand as staticBrand } from "@/lib/brand";

export type SettingScope = "public" | "server" | "secret";
export type SettingKind = "text" | "email" | "from-address" | "https-url" | "enum" | "boolean" | "secret";

/** Check kinds a dangerous setting can name. Each has a runner in ./checks.ts. */
export type CheckKind =
  | "brand.urls_reachable"
  | "email.sender_domain"
  | "email.provider_credentials";

export type SettingValue = string | boolean;

export type SettingDefinition = {
  key: string;
  group: "brand" | "email";
  scope: SettingScope;
  kind: SettingKind;
  description: string;
  /** Environment variable used when no version is active (bootstrap/fallback). */
  fallbackEnv?: string;
  /** Development default when neither a version nor the environment is set. */
  defaultValue: SettingValue | null;
  requiredInProduction: boolean;
  /** Needs a passing, recent check and `confirm: true` on every publish. */
  dangerous: boolean;
  check?: CheckKind;
  values?: readonly string[];
  /** Human label for the admin screen and the report. */
  label: string;
};

const EMAIL = /^[^\s@<>]+@[^\s@<>.]+\.[^\s@<>]+$/;

function fail(message: string): never {
  throw new Error(message);
}

function text(value: unknown, key: string): string {
  if (typeof value !== "string") fail(`${key} must be text`);
  return value.trim();
}

function email(value: unknown, key: string): string {
  const trimmed = text(value, key);
  if (!EMAIL.test(trimmed)) fail(`${key} must be an email address`);
  return trimmed;
}

/** `Name <address>` or a bare address, as used in a From header. */
function fromAddress(value: unknown, key: string): string {
  const trimmed = text(value, key);
  const match = /^(?:"?([^"<>]{1,80})"?\s*<\s*([^<>\s]+)\s*>|([^<>\s]+))$/.exec(trimmed);
  if (!match) fail(`${key} must be "Name <address>" or an address`);
  const address = match[2] ?? match[3];
  if (!EMAIL.test(address)) fail(`${key} must contain a valid email address`);
  if (/[\r\n]/.test(trimmed)) fail(`${key} must not contain line breaks`);
  return trimmed;
}

function httpsUrl(value: unknown, key: string): string {
  const trimmed = text(value, key);
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    fail(`${key} must be an absolute https URL`);
  }
  if (url.protocol !== "https:") fail(`${key} must use https`);
  if (url.username || url.password) fail(`${key} must not contain credentials`);
  return url.toString().replace(/\/$/, "");
}

function oneOf(value: unknown, key: string, values: readonly string[]): string {
  const trimmed = text(value, key);
  if (!values.includes(trimmed)) fail(`${key} must be one of: ${values.join(", ")}`);
  return trimmed;
}

function booleanValue(value: unknown, key: string): boolean {
  if (typeof value === "boolean") return value;
  if (value === "true" || value === "1") return true;
  if (value === "false" || value === "0" || value === "") return false;
  fail(`${key} must be true or false`);
}

function secretValue(value: unknown, key: string): string {
  if (typeof value !== "string") fail(`${key} must be a secret string`);
  const trimmed = value.trim();
  if (trimmed.length < 8) fail(`${key} must be at least 8 characters`);
  if (trimmed.length > 4096) fail(`${key} must be at most 4096 characters`);
  // A value with a line break is almost always a pasted file, not a key.
  if (/[\r\n]/.test(value)) fail(`${key} must be a single line`);
  return trimmed;
}

const SETTING_CHOICES_PROVIDER = ["outbox", "postmark"] as const;

export const SETTINGS = {
  "brand.legal_entity": {
    key: "brand.legal_entity",
    group: "brand",
    scope: "public",
    kind: "text",
    label: "Registered legal entity",
    description: "Shown on receipts, invoices and legal pages.",
    fallbackEnv: "NEXT_PUBLIC_LEGAL_ENTITY",
    defaultValue: staticBrand.legalName,
    requiredInProduction: true,
    dangerous: false,
    validate: (value) => {
      const trimmed = text(value, "brand.legal_entity");
      if (trimmed.length < 2) fail("brand.legal_entity is too short to be an entity name");
      if (trimmed.length > 160) fail("brand.legal_entity is too long");
      return trimmed;
    },
  },
  "brand.support_email": {
    key: "brand.support_email",
    group: "brand",
    scope: "public",
    kind: "email",
    label: "Support address",
    description: "Address on support links, legal pages and email footers.",
    fallbackEnv: "NEXT_PUBLIC_SUPPORT_EMAIL",
    defaultValue: staticBrand.supportEmail,
    requiredInProduction: true,
    dangerous: false,
    validate: (value) => email(value, "brand.support_email"),
  },
  "brand.email_from": {
    key: "brand.email_from",
    group: "brand",
    scope: "public",
    kind: "from-address",
    label: "Transactional From header",
    description: "Sender shown in verification and reset emails. Its domain must be verified with the provider.",
    fallbackEnv: "NEXT_PUBLIC_EMAIL_FROM",
    defaultValue: staticBrand.emailFrom,
    requiredInProduction: true,
    dangerous: true,
    check: "email.sender_domain",
    validate: (value) => fromAddress(value, "brand.email_from"),
  },
  "brand.app_url": {
    key: "brand.app_url",
    group: "brand",
    scope: "public",
    kind: "https-url",
    label: "Application URL",
    description: "Canonical origin used in links, metadata and emails.",
    fallbackEnv: "NEXT_PUBLIC_APP_URL",
    defaultValue: staticBrand.urls.app,
    requiredInProduction: true,
    dangerous: true,
    check: "brand.urls_reachable",
    validate: (value) => httpsUrl(value, "brand.app_url"),
  },
  "brand.auth_callback_url": {
    key: "brand.auth_callback_url",
    group: "brand",
    scope: "server",
    kind: "https-url",
    label: "Auth callback URL",
    description: "Where the auth provider sends a signed-in user back.",
    fallbackEnv: "AUTH_CALLBACK_URL",
    defaultValue: staticBrand.urls.authCallback,
    requiredInProduction: true,
    dangerous: true,
    check: "brand.urls_reachable",
    validate: (value) => httpsUrl(value, "brand.auth_callback_url"),
  },
  "brand.paddle_webhook_url": {
    key: "brand.paddle_webhook_url",
    group: "brand",
    scope: "server",
    kind: "https-url",
    label: "Paddle webhook URL",
    description: "Public endpoint Paddle calls. Changing it needs a matching change in Paddle.",
    fallbackEnv: "PADDLE_WEBHOOK_URL",
    defaultValue: staticBrand.urls.paddleWebhook,
    requiredInProduction: true,
    dangerous: true,
    check: "brand.urls_reachable",
    validate: (value) => httpsUrl(value, "brand.paddle_webhook_url"),
  },
  "email.provider": {
    key: "email.provider",
    group: "email",
    scope: "server",
    kind: "enum",
    label: "Email provider",
    description: "Which delivery backend sends verification and reset mail.",
    fallbackEnv: "EMAIL_PROVIDER",
    defaultValue: "outbox",
    requiredInProduction: true,
    dangerous: false,
    values: ["outbox", "postmark"] as const,
    validate: (value) => oneOf(value, "email.provider", SETTING_CHOICES_PROVIDER),
  },
  "email.sandbox": {
    key: "email.sandbox",
    group: "email",
    scope: "server",
    kind: "boolean",
    label: "Sandbox delivery",
    description: "Allows the file outbox in production when it has a directory to write to.",
    fallbackEnv: "EMAIL_SANDBOX",
    defaultValue: false,
    requiredInProduction: false,
    dangerous: false,
    validate: (value) => booleanValue(value, "email.sandbox"),
  },
  "email.outbox_dir": {
    key: "email.outbox_dir",
    group: "email",
    scope: "server",
    kind: "text",
    label: "Outbox directory",
    description: "Directory the file outbox writes to. Server path; never shown to a browser.",
    fallbackEnv: "EMAIL_OUTBOX_DIR",
    defaultValue: "",
    requiredInProduction: false,
    dangerous: false,
    validate: (value) => {
      const trimmed = text(value, "email.outbox_dir");
      if (trimmed.includes("\0")) fail("email.outbox_dir must be a path");
      return trimmed;
    },
  },
  "email.api_key": {
    key: "email.api_key",
    group: "email",
    scope: "secret",
    kind: "secret",
    label: "Email provider API key",
    description: "Encrypted at rest. Never returned by any endpoint, log line or audit row.",
    fallbackEnv: "EMAIL_API_KEY",
    defaultValue: null,
    requiredInProduction: false,
    dangerous: false,
    validate: (value) => secretValue(value, "email.api_key"),
  },
} as const satisfies Record<string, SettingDefinition & { validate: (value: unknown) => SettingValue }>;

export type SettingKey = keyof typeof SETTINGS;
export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];

export function isSettingKey(key: string): key is SettingKey {
  return Object.prototype.hasOwnProperty.call(SETTINGS, key);
}

export function settingDefinition(key: SettingKey): SettingDefinition {
  return SETTINGS[key];
}

export function publicSettingKeys(): SettingKey[] {
  return SETTING_KEYS.filter((key) => SETTINGS[key].scope === "public");
}

/**
 * Validate and normalise a value for one key. Errors name the key and what is
 * wrong, never the value itself, so a failed write cannot echo a secret into a
 * response or a log.
 */
export function parseSettingValue(key: SettingKey, value: unknown): SettingValue {
  return SETTINGS[key].validate(value);
}

/** The domain part of the From header, used by the sender-domain check. */
export function senderDomain(from: string): string | null {
  const match = /<\s*([^<>\s]+)\s*>$/.exec(from) ?? /^([^<>\s]+)$/.exec(from.trim());
  const address = match?.[1];
  if (!address) return null;
  const at = address.lastIndexOf("@");
  return at === -1 ? null : address.slice(at + 1).toLowerCase();
}

/** Environment value coerced to the registry's type, or undefined when absent. */
export function environmentValue(key: SettingKey, env: Record<string, string | undefined>): unknown {
  const definition = SETTINGS[key];
  const raw = definition.fallbackEnv ? env[definition.fallbackEnv]?.trim() : undefined;
  if (raw === undefined || raw === "") return undefined;
  return definition.kind === "boolean" ? raw === "1" || raw.toLowerCase() === "true" : raw;
}

/** Values that must never be rendered, logged or returned. */
export function isSecretKey(key: SettingKey): boolean {
  return SETTINGS[key].scope === "secret";
}
