# Platform Settings — plan for approval

**Status: proposal. Nothing is built yet.** This file is the plan the brief asks
for: typed registry, encrypted secrets with an environment-only application key,
immutable versions with rollback, a runtime read path, check buttons, a go-live
checklist, and an admin UI in the separate admin app with its own login and
mandatory 2FA.

Read this, answer the five questions in §9, and I will build **steps 1–2 only**
(registry, encrypted storage, brand and email provider reading through it) and
stop for review.

---

## 1. What this replaces, and what it does not

Today every platform value is read from the environment:

| Value | Read today by | Changes today need |
| --- | --- | --- |
| Brand domain, support email, From address, legal entity, app URL, callback, Paddle URL | `src/lib/brand.ts` (`NEXT_PUBLIC_*`) | a rebuild and a redeploy |
| Email provider, sandbox flag, outbox directory | `src/server/email/policy.ts` | a restart, and in production a correct env set or the server refuses to start |

That is correct for a prototype and wrong for an operator: changing a support
address or a From header should be a reviewed, audited, reversible action in an
admin UI, not an edit to a host's environment file.

**What stays in the environment, permanently:**

- `DATABASE_URL` and the database role password (they are how the app reaches
  settings at all);
- `SETTINGS_ENCRYPTION_KEY` — the application key that decrypts stored secrets.
  It is never stored in the database, never sent to a browser, never logged;
- `EMAIL_CRON_SECRET`;
- the `NEXT_PUBLIC_*` build values, for now, as the **build-time fallback**
  (§6.3 explains exactly why this is a real limitation, not a detail).

Everything else in the registry becomes an operator-editable setting.

## 2. The typed registry (code, not database)

One file, `src/server/settings/registry.ts`, is the single source of truth:

```ts
export const SETTINGS = {
  "brand.support_email": {
    kind: "string",
    format: "email",
    scope: "public",          // may be rendered to a browser
    fallbackEnv: "NEXT_PUBLIC_SUPPORT_EMAIL",
    requiredInProduction: true,
    description: "Address shown on support links and legal pages.",
  },
  "brand.email_from": { kind: "string", format: "email-with-name", ... },
  "brand.legal_entity": { kind: "string", requiredInProduction: true, ... },
  "brand.app_url": { kind: "string", format: "https-url", ... },
  "brand.auth_callback_url": { kind: "string", format: "https-url", ... },
  "brand.paddle_webhook_url": { kind: "string", format: "https-url", ... },
  "email.provider": { kind: "enum", values: ["outbox", "postmark"], ... },
  "email.sandbox": { kind: "boolean", ... },
  "email.outbox_dir": { kind: "string", scope: "server", ... },
  "email.api_key": { kind: "secret", scope: "secret", ... },
} as const satisfies Record<string, SettingDefinition>;
```

Rules:

- A key that is not in the registry cannot be stored. The table has a `key`
  column with a foreign-key-like check against a generated `settings_keys`
  table, so a typo fails at write time, not at read time.
- Each definition carries its own validator (built on the same validation style
  the rest of the server uses — no new dependency). Validation runs on **write**
  and again on **read** of a stored value; an invalid stored value is treated as
  missing and reported, never silently used.
- `scope` decides everything downstream: `public` (safe to render), `server`
  (never sent to the browser), `secret` (encrypted at rest, never returned —
  only "set / not set", last four characters, and who changed it).
- Adding a setting is a code change with a test. That is deliberate: "typed"
  means the type lives with the code that consumes it.

## 3. Encrypted secrets, environment-only application key

- Algorithm: AES-256-GCM. A fresh 12-byte IV per write; the stored value is
  `v1.<key-id>.<iv>.<ciphertext>.<tag>` (base64url). The `key-id` names the key
  that encrypted it, so rotation does not need a flag day.
- The key comes from `SETTINGS_ENCRYPTION_KEY`, a 32-byte base64 string. It is
  read once at startup into a module-private value.
- **Production refuses to start** when: the variable is missing, is not 32
  bytes, a secret setting exists that cannot be decrypted with the current key,
  or a `secret` setting is required and unset. Development fails the same way
  only when a secret is actually read, with a clear message.
- Additional authenticated data binds each ciphertext to its key name, so a
  ciphertext cannot be moved to another setting.
- **Rotation:** `SETTINGS_ENCRYPTION_KEY` plus optional
  `SETTINGS_ENCRYPTION_KEY_PREVIOUS`. Reads try the current key, then the
  previous one; a `settings:reencrypt` script rewrites every secret with the
  current key and reports how many were rewritten. The old key is removed only
  after that script reports zero.
- **Never** rendered: no API returns ciphertext or plaintext. The read path
  returns a redacted marker for `secret` settings; only the server code that
  consumes a secret (the email provider adapter) asks for the plaintext, through
  a function that returns it to that call only.
- The key is not in the repo, not in `.env.example` (only its name), not in the
  admin app's bundle, and not in the database. Losing it means re-entering the
  secrets, not losing data; that is documented in the runbook.

## 4. Immutable versions and rollback

```sql
platform_setting_versions (
  id uuid, key text, version int,
  value jsonb,            -- plaintext for public/server; ciphertext for secret
  is_secret boolean,
  created_by_admin_id uuid, reason text, change_summary text,
  created_at timestamptz,
  primary key (key, version)
);
platform_settings_active (
  key text primary key, version int not null, updated_at timestamptz
);
platform_setting_checks (
  id uuid, key text, version int, kind text, ok boolean,
  detail text, ran_by_admin_id uuid, ran_at timestamptz
);
```

- A write is: validate → insert a **new** version row → flip the active pointer,
  in one transaction. Nothing is ever updated in place; there is no `UPDATE` on
  `platform_setting_versions` and the migration installs a trigger that refuses
  one, the same pattern already used for recovery codes.
- Rollback publishes a new version whose value equals the old one, with
  `reason = 'rollback of vN'`. History is never rewritten.
- Diff (old vs new, field by field) and a one-click rollback of the last 20
  versions are part of the admin UI (step 4), not of step 2.
- Version rows are written by the admin app's role, `admin_app`. The product
  app connects as `app_user` and gets `SELECT` only on the active view. No
  setting write path exists in the product app at all.

## 5. Runtime read path

```
request → resolveSetting(key)
        → in-process cache keyed by (key, active version)   [hit: return]
        → SELECT active version row (as app_user)
        → validate → cache → return
```

- The cache key includes the version, so publishing is a cache-key change, not a
  purge race: the next request sees the new version without waiting for a TTL.
- Values are resolved per request at the points that need them, not captured at
  module load. Server code calls `resolveSetting("brand.support_email")`;
  reading a secret calls `resolveSecret("email.api_key")`, which is the only
  function that decrypts.
- Failure policy: a missing or invalid value falls back to the documented
  registry fallback (the environment variable) and records a
  `settings_fallback` log line. In production, a **required** setting with no
  valid value and no fallback refuses the request with a 503 and a clear
  message, rather than serving a blank legal entity or a wrong From address.
- The read path is server-only (`import "server-only"` style guard: the module
  throws if imported into a client component build).

## 6. Brand and email provider reading through it (step 2 scope)

### 6.1 Email

- `emailProviderName()` and `emailProviderProblems()` take their values from the
  resolver: provider, sandbox flag, outbox directory, From address.
- The API key is a `secret` setting; the adapter asks for it at send time. The
  outbox provider needs no key and remains the default in development.
- Startup validation keeps its current shape (production with no real provider
  must not start) but reads the **resolved** values, and its message names the
  setting key, so an operator knows what to fix in the admin UI.
- `realProviders` stays empty until a provider account and verified domain
  exist. No adapter is invented in this step.

### 6.2 Brand

- `brand.ts` becomes a resolved value rather than a module-level constant:
  server code (metadata, legal pages, emails, receipts) reads
  `resolveBrand()`, which merges registry values over the build-time fallbacks.
- Client components that need brand values receive them as props from a server
  component (the root layout already is one). Where a client component imports
  `brand` today, it keeps the build-time value and is listed as a follow-up;
  step 2 moves the user-visible legal/support surfaces first.

### 6.3 The honest limitation

`NEXT_PUBLIC_*` values are inlined into the browser bundle **at build time**.
A registry value cannot change text that was already compiled into the client
bundle. So in step 2:

- server-rendered text, page metadata, emails and API responses honour the
  setting immediately;
- text rendered by a client component still shows the build-time value until it
  is moved to a server component or passed down as a prop.

I will list every remaining client-side instance in the step-2 report rather
than claim the whole brand is runtime-editable. Closing that fully is a later
step (a runtime brand endpoint plus a client provider).

## 7. Check buttons and the go-live checklist

**Checks** (step 4 UI, step 2 engine): each check is a server function that
writes a `platform_setting_checks` row.

- `email.send_test` — send one message to the signed-in admin's address through
  the resolved provider, and record the provider's message id or the error.
  Never records the key.
- `email.provider_credentials` — a provider-specific probe (Postmark: fetch the
  server's sending domain status) with a 10-second timeout.
- `brand.urls_reachable` — HEAD each configured URL; report status and
  redirect target.
- `settings.key_health` — can every stored secret be decrypted with the current
  key, and is the previous key still needed?

A check is a statement about a moment, not a guarantee: the UI shows "last run,
by whom, result", never a green check that hides a later failure.

**Go-live checklist** is a fixed list in code with each item derived from a
check or a query, not hand-ticked:

1. all `requiredInProduction` settings have a valid active version;
2. every secret decrypts with the current key;
3. a test email was delivered in the last 24 hours;
4. the From domain is the configured one and its provider reports it verified;
5. every brand URL is reachable over https and matches the configured origin;
6. the product app's role is still `app_user` with no bypass (the guard added
   in hardening runs here too);
7. the last publish was not a rollback within the last hour.

## 8. Admin UI (separate app, own login, mandatory 2FA)

`docs/saas-plan.md` §8 already specifies the admin app; this follows it.

- **New app at `admin/`**, its own `package.json`, lockfile, build and deploy
  target, its own domain (`admin.<domain>`). It is not a route in the product
  app. The prototype at `src/app/admin/plans` is mock data inside the product
  app and will be removed when the real screen exists (step 4) — leaving it
  would suggest an admin surface the product app must never have.
- **Own auth:** `admin_users`, invite-only, Argon2id, **TOTP required at every
  login**, own session table, `__Host-admin_session` cookie on the admin host,
  8-hour absolute / 30-minute idle, separate signing key. No signup, no
  email-only reset.
- **Database:** connects as `admin_app` (no `BYPASSRLS`, no tenant table
  ownership). Settings reads and writes go through typed functions that check
  the admin's permission, write an `admin_access_log` row in the same
  transaction, and only then return or change anything.
- **Screens (step 4):** Settings list grouped by registry `group`; per-setting
  page with current value, last 20 versions, diff, publish with a required
  reason, rollback; secret fields show "set, ends 4f2a" and a replace control;
  checks panel with the buttons above; go-live checklist; audit log.
- **Blast radius** for each publish: which settings change, which are public,
  and whether the change needs a rebuild (the `NEXT_PUBLIC_*` limitation in
  §6.3). Stated before the publish button, not after.

## 9. Steps, and where step 2 stops

| Step | Scope | Done when |
| --- | --- | --- |
| **1** | Registry, validators, generated `settings_keys`, `resolveSetting`/`resolveSecret`, test suite for every definition (valid, invalid, fallback, secret redaction) | `bun test` covers every key; no consumer changed yet |
| **2** | Migration (versions, active pointer, append-only trigger, admin_app grants), encryption module with key checks and rotation script, `resolveBrand()` and email provider reading through the resolver, startup validation on resolved values | the app runs with values from a seeded active version; deleting a seeded value falls back to env; a wrong key fails startup with a clear message; tests cover encrypt/decrypt/rotate/tamper |
| 3 | Versions + rollback API in the product-adjacent service layer (no UI), publish/rollback tests, audit rows | publishing and rollback are atomic and audited |
| 4 | Admin app: auth (2FA), settings screens, diff, rollback, checks, go-live checklist | signed-in admin can change a brand value and see it in the product app without a rebuild (server-rendered surfaces) |
| 5 | Email provider adapter (when a provider exists), secret rotation in the UI | test email delivered, key rotated |
| 6 | Client-side brand runtime (brand endpoint + provider), removing the build-time limitation of §6.3 | no brand text in the client bundle |
| 7 | Runbook updates, staging deploy, prove RLS/admin role in staging | every go-live item green on staging |

**Step 2 is the stopping point for your review.** It ends with: registry and
types in code, encrypted secret storage with the environment-only key, brand and
email provider reading through the resolver, tests, and a short report listing
what is runtime-editable and what is still build-time.

## 10. Questions I need answered before building

1. **Admin app location.** A new `admin/` app with its own `package.json` and
   lockfile in this repository (recommended: one repo, two deployables, no
   workspace tooling to add), or a separate repository? The plan assumes the
   former.
2. **Precedence.** When a setting has an active database version *and* an
   environment variable, which wins? Recommended: **database wins**, environment
   is only the fallback/bootstrap — otherwise the admin UI would appear to do
   nothing on a host that still sets the variable.
3. **Key provisioning.** Do you want `SETTINGS_ENCRYPTION_KEY` generated and
   stored by you in the host's secret store (recommended, and the only version
   that matches "environment-only"), or generated by a script in this repo that
   prints it once?
4. **Secrets in step 2.** Step 2 stores secrets but no admin UI exists yet, so
   the only secret would be seeded by a script. Is it acceptable for step 2 to
   ship the encryption layer with zero real secrets, proved by tests, or do you
   want the first secret (an email API key) created in step 2 even though you
   have no provider account yet?
5. **Scope of "brand reading through it" for step 2.** Server-rendered surfaces
   + emails + metadata now, with the client-bundle limitation reported (my
   recommendation), or wait until step 6 so nothing is half-moved?

## 11. Non-goals for steps 1–2

- No email provider adapter, no real sending.
- No admin UI, no admin authentication, no 2FA (those are steps 3–4).
- No plan/pricing documents, feature flags or per-business overrides; the
  registry starts with brand and email only, and adding a domain later must not
  require schema changes.
- No client-side runtime brand.
- No deployment.

## The admin app (`admin/`)

Step 3 of the plan: a separate deployable, not a section of the product.

- **Own identity.** `admin_users` and `admin_sessions` are unrelated to product
  `users` / `sessions`. A product business owner — with any role, in any
  business, even with 2FA — cannot read or write platform settings: the engine
  looks the actor up in `admin_users` joined to a live `admin_sessions` row and
  refuses anything else. `tests/settings.test.ts` proves this for publish,
  rollback and secret reads.
- **Mandatory TOTP.** Every login requires password and a 6-digit code; a session
  records `totp_verified_at` and the engine refuses a session without it. Codes
  are verified with a ±1 step window. Five failures per account or IP lock the
  login (shared `auth_throttle`, action `admin_login`, 30s doubling up to 15
  minutes).
- **Sessions.** 8 hours absolute, 30 minutes idle; both re-checked on every
  request, along with revocation and the admin being disabled. The cookie is
  `__Host-admin_session` in production (Secure, host-only) and `admin_session`
  on plain-http localhost.
- **Database role.** `admin_app` (created in `0006`, no login, no tenant grants).
  Give it a password with
  `DATABASE_URL=postgres://owner:... APP_DB_PASSWORD=... ADMIN_APP_PASSWORD=... bun run db:bootstrap-role`.
  The admin app refuses to start in production without `ADMIN_DATABASE_URL`.
- **First account.** `cd admin && ADMIN_DATABASE_URL=... bun run admin:bootstrap -- --email you@example.com`.
  It prints the generated password and TOTP secret exactly once, refuses
  production without `--allow-production`, refuses a non-loopback database
  without `--allow-remote`, and refuses if any admin already exists. There is no
  signup route.
- **Screens.** Settings list (grouped, masked secrets), setting detail (edit with
  a required reason, history, two-version line diff, one-click rollback),
  Checks (URL HEAD check recorded per dangerous key, provider credentials,
  read-only sender/DNS status, real outbox test email), and the Go-live
  checklist derived from the database.
- **Deployment.** The app is not deployed yet. Its CI job type-checks and builds
  it; there is no image, Caddy route or staging URL.

### Rotation, and what it does not rewrite

`settings:rotate --apply` re-encrypts the **active** secret version with the new
key and appends a new version plus an audit row. Historical versions are
append-only and stay encrypted with the key that wrote them. `settings:check`
therefore judges active versions and prints how many historical versions still
need the previous key. Keep `SETTINGS_ENCRYPTION_KEY_PREVIOUS` while a rollback
to a pre-rotation version must remain possible; without it, such a rollback
publishes a value the app cannot decrypt and the resolver falls back and reports
the setting as invalid rather than serving a secret it could not read.
