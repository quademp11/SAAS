# Staging runbook

**One path: Docker Compose on a single VPS, with Postgres 17 in the same stack.**

`docs/saas-plan.md` sketches Vercel + Neon. That is not the path this repository
was built for, and the difference matters:

- the app keeps a long-lived `pg` pool and runs migrations as one-shot jobs,
  which a single host does naturally and a serverless platform does not;
- the database must be reached as the non-owner `app_user` with RLS forced,
  which needs a bootstrap job that a managed serverless database does not run;
- staging is one box to inspect, not a platform configuration.

If Vercel + Neon is chosen later, the Dockerfile and compose file stay useful
for local parity, but the deploy steps below are replaced wholesale.

**Status: not deployed.** No host, domain or database credentials exist yet, so
this is the prepared path, not a record of a completed deployment.

## 1. What to create, in this order

Create each item before moving to the next; later steps need the earlier ones.

1. **A VPS.** 2 vCPU / 4 GB RAM / 40 GB SSD is enough for staging. Ubuntu 24.04
   LTS. Add your SSH key at creation, disable password SSH, and open only 22,
   80 and 443.
2. **Docker Engine with the Compose v2 plugin** on that host. Postgres is not
   installed on the host; the stack owns its database.
3. **A DNS record.** `staging.<your-domain>` → the VPS IPv4 address, with `www`
   left alone. Wait for propagation before requesting TLS.
4. **A registered legal entity name.** `NEXT_PUBLIC_LEGAL_ENTITY` must not be
   the placeholder; the production build refuses it. If the entity is not
   registered yet, staging cannot be built — that is deliberate.
5. **No published app port.** The stack's `caddy` service is the only thing
   with published ports (80/443) and the only route to the app; `app` exposes
   `3000` to the compose network only. `deploy/Caddyfile` obtains and renews the
   certificate for `STAGING_HOST` and proxies to `app:3000`. Set
   `STAGING_HOST=staging.<your-domain>`. Do not add a port mapping for `app`
   "just to test": that route skips the proxy and the same-origin checks see
   the wrong host.
6. **Secrets on the host.** `/srv/app/.env.staging`, mode `0600`, owned by the
   deploy user, never committed. `.env.staging` is gitignored.

## 2. Secrets and variables

Brand — all seven are required by the build and again at startup:

| Variable | Staging value |
| --- | --- |
| `NEXT_PUBLIC_BRAND_DOMAIN` | `staging.<your-domain>` |
| `NEXT_PUBLIC_SUPPORT_EMAIL` | an address you actually read |
| `NEXT_PUBLIC_EMAIL_FROM` | `no-reply@staging.<your-domain>` (needs SPF/DKIM before real mail) |
| `NEXT_PUBLIC_LEGAL_ENTITY` | the registered entity; the placeholder fails the build |
| `NEXT_PUBLIC_APP_URL` | `https://staging.<your-domain>` |
| `AUTH_CALLBACK_URL` | `https://staging.<your-domain>/api/auth/callback` |
| `PADDLE_WEBHOOK_URL` | `https://staging.<your-domain>/api/webhooks/paddle` (sandbox only, unused) |

Database:

| Variable | Purpose |
| --- | --- |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | the owner/migrator role; generate 32+ random characters |
| `APP_DB_PASSWORD` | 32+ random characters; `bootstrap-role` gives it to `app_user` |

`DATABASE_URL` is composed by the compose file; do not type it by hand.

Proxy trust:

| Variable | Value |
| --- | --- |
| `TRUSTED_PROXY` | The compose file sets `1` because its `caddy` service is the only route to the app. Set it **only** when a proxy you control adds `x-forwarded-host` / `x-forwarded-proto` / `x-forwarded-for`. If you ever run the app without a proxy, remove it. |

With `TRUSTED_PROXY` unset the same-origin check compares `Origin` with the
`Host` header the client sent, and the client address for rate limiting is not
taken from `x-forwarded-for`. That is deliberate: those headers are supplied by
the caller, so trusting them without a proxy lets a forged request claim any
origin (bypassing the CSRF check) or spend someone else's rate limit. Turning it
on without a proxy in front is the same hole.

The production server prints a startup warning when `TRUSTED_PROXY` is off: the
client address is then unknown, so per-IP rate limiting is blind. That is the
correct state for an app no one can reach directly, and an incomplete one for
anything else.

Email — staging is a sandbox until a real provider exists:

| Variable | Staging value |
| --- | --- |
| `EMAIL_PROVIDER` | `outbox` |
| `EMAIL_SANDBOX` | `1` (without it the production server refuses to start) |
| `EMAIL_OUTBOX_DIR` | `/var/lib/app/outbox` — mount it as a volume so messages survive a restart |
| `EMAIL_CRON_SECRET` | 32+ random characters; the cron endpoint refuses everything without it |

Platform settings key — the application key for stored secrets:

| Variable | Staging value |
| --- | --- |
| `SETTINGS_ENCRYPTION_KEY` | `bun run settings:keygen` prints one 32-byte base64 key. Put it in the host's secret store and keep an offline copy. The production server refuses to start without it. |
| `SETTINGS_ENCRYPTION_KEY_PREVIOUS` | Only during a rotation, below. |

It is never stored in the database, never committed and never logged. If it is
lost, the settings themselves survive but every secret (currently the email API
key) must be entered again; there is no recovery from the ciphertext.

**Rotation**, exactly this order:

1. `bun run settings:keygen` → the new key.
2. Put the old key in `SETTINGS_ENCRYPTION_KEY_PREVIOUS` and the new key in
   `SETTINGS_ENCRYPTION_KEY`, then restart. Reads still work: the previous key
   decrypts what is stored.
3. `bun run settings:rotate --apply` once (it prints counts only) rewrites
every secret with the new key and appends audit rows.
4. Remove `SETTINGS_ENCRYPTION_KEY_PREVIOUS` and restart.
5. `bun run settings:check` fails if any stored secret still needs a key that
   is no longer configured.

Brand and email values live in platform settings (database first, then the
environment, then the registry default). Changing the support address, From
header or provider is a settings change from the admin app, not an environment
edit; `DATABASE_URL` and the key above are the only settings that never come
from that store. Until the admin UI exists (step 4), the audited service in
`src/server/settings/store.ts` is the only writer.

**There is no real email delivery.** The outbox writes one JSON file per
message; verification and reset links must be read from that directory (or the
development page) until a provider account, API key and verified sending domain
exist. See `src/server/email/providers/README.md`.

## 3. First deploy

```sh
git clone <repo> /srv/app && cd /srv/app
cp .env.example .env.staging          # fill in every value above
chmod 600 .env.staging
docker compose --env-file .env.staging -f docker-compose.staging.yml up -d --build
```

The stack orders itself: Postgres healthy → `migrate` applies
`db/migrations/*.sql` as the owner → `bootstrap-role` gives `app_user` its login
password → `app` and `caddy` start. `caddy` is the only thing exposed; `app`
has no published port.

Drain the email queue every minute, on the host:

```cron
* * * * * curl -fsS -X POST -H "x-email-cron-secret: $EMAIL_CRON_SECRET" \
  https://staging.<your-domain>/api/email/cron >/dev/null
```

## 4. Post-deploy checks — do all of them before calling staging "up"

1. `docker compose --env-file .env.staging -f docker-compose.staging.yml ps`
   shows `postgres`, `app` and both one-shot jobs exited 0.
2. `docker compose logs app` has no `Refusing to start` line. A missing
   `SETTINGS_ENCRYPTION_KEY` or a provider that cannot deliver stops it here.
3. `bun run settings:check` passes on the host with the same key.
4. `curl -sI http://<the VPS public IP>/login` answers 301/308 to https, and
   `curl -sI http://app:3000` from the host fails — the app is not reachable
   without Caddy.
3. `curl -s https://staging.<your-domain>/api/auth/session` → 401 with
   `{"error":{"code":"unauthenticated"…}}`.
4. `curl -s https://staging.<your-domain>/login` → 200, and the page renders.
5. Sign up through `/signup`, run the cron once, read the verification link from
   `EMAIL_OUTBOX_DIR`, open it, then sign in at `/login` and reach `/account`.
6. Request a password reset, read the reset link the same way, choose a new
   password, and sign in with it.
7. `curl -s -o /dev/null -w '%{http_code}' -X POST
   -H 'x-email-cron-secret: wrong' https://staging.<your-domain>/api/email/cron`
   → 403.
8. **Prove RLS on the deployed database.** With two businesses created through
   the UI or API:
   ```sh
   DATABASE_URL='postgres://app_user:<APP_DB_PASSWORD>@127.0.0.1:5432/<POSTGRES_DB>' \
     bun scripts/prove-rls.mjs
   ```
   Every check must pass. The script runs as `app_user` inside a transaction it
   always rolls back, so it writes nothing. Exit code 2 means fewer than two
   businesses are visible — create them and re-run.
9. `POST /api/businesses` with a foreign `Origin` → 403, including one sent
   with a forged `x-forwarded-host` that matches it.
10. Restart the app container; existing sessions still resolve (they live in
    Postgres, not memory).

## 5. The admin app: local setup, recovery and operations notes

### Local setup in one command

From the repository root, on Windows or anything else:

```sh
bun run dev:admin
```

It starts (or reuses) the development database exactly as `bun run dev:db`,
gives `admin_app` its development login, writes `admin/.env.local` (admin DSN,
a stable development encryption key, local outbox) and creates the first admin
if there is none, printing the password and TOTP secret **once**. Then:

```sh
cd admin && bun run dev      # http://127.0.0.1:3200
```

Re-running `bun run dev:admin` does not create a second admin. Pass
`--email you@example.com` to choose the first admin's address, and `--skip-db`
when the database is already running.

### Recovery for an existing admin

There is no password or 2FA reset in the admin UI, by design. The break-glass
command needs direct database access, prints the new values once and revokes
every session for that admin:

```sh
cd admin
ADMIN_DATABASE_URL="postgres://admin_app:<password>@db:5432/<db>" bun run admin:recover -- \
  --email you@example.com --reset-totp --reset-password
```

- It must connect as `admin_app`; any other role is refused.
- It refuses `NODE_ENV=production` without `--allow-production`, and a
  non-loopback database without `--allow-remote`.
- It writes an `admin_events` row with action `recovery`, the fields changed and
  the number of sessions revoked. It never re-enables a disabled admin.
- Prove identity out of band first. The command is not authentication.

### Operations notes

- **Keep `SETTINGS_ENCRYPTION_KEY_PREVIOUS` until old versions can no longer be
  rolled back.** `settings:rotate --apply` rewrites the *active* version only;
  history is append-only. Rolling back to a version written before the rotation
  needs the previous key, or the secret cannot be decrypted and the publish is
  refused.
- **Keep an offline copy of the current key.** The key is not in the database
  and cannot be recovered from it. Store it in the host's secret manager and in
  an offline vault; losing it means re-entering every stored secret, and a
  restore of an old database backup without the matching old key leaves those
  secrets unreadable.
- **If the key is lost:** the server refuses to start in production. Generate a
  new key, set it as `SETTINGS_ENCRYPTION_KEY`, start, and re-enter each secret
  through the admin app (the old ciphertext stays in history but is unreadable).
  Non-secret settings are unaffected.
- **Rotation with history:** after rotating, `bun run settings:check` reports any
  historical version that still needs the outgoing key. That is expected; it is
  not a failure of the active secret.
- **Backups** must contain the database *and* the key material, separately. A
  restored database without its key has unreadable secrets.

## 7. Scheduled jobs

Two jobs must be triggered by a scheduler (cron on the host, or an external
scheduler). Neither runs inside the app process.

### Email queue

- **Endpoint:** `POST /api/email/cron`
- **Secret header:** `x-email-cron-secret: <EMAIL_CRON_SECRET>`
- **Frequency:** every minute.
- **What it does:** claims due rows from `email_queue`, sends them through the
  configured provider, retries with backoff up to five attempts, and recovers
  rows abandoned in `sending` for more than five minutes.
- **If it stops:** verification and reset emails are not delivered; the outbox
  (or provider) backlog grows. The job-status endpoint reports the last
  successful send (`emailQueue.lastSuccessAt`). The dashboard does not warn
  about email, because email delivery is platform-wide, not per business.

### Recurring expenses

- **Endpoint:** `POST /api/businesses/:businessId/expenses/recurring/run`
- **Secret header:** `x-expense-cron-secret: <EXPENSE_CRON_SECRET>` (falls back
  to `EMAIL_CRON_SECRET`)
- **Frequency:** daily (early morning in the business time zone).
- **What it does:** creates one expense per due template and period, advances
  `next_run_on`, and records `last_error` / `failure_count` on failure.
- **If it stops:** due templates accumulate; the dashboard shows a warning and
  the job-status endpoint reports `recurringExpenses.failed` and `.due`. A
  failed run leaves the due date in place, so the next run retries it.

### Job status

- **Endpoint:** `GET /api/businesses/:businessId/jobs/status`
- **Permission:** `jobs.read` (owner and admin only).
- **Returns:** last successful run of each job, plus counts of failed and due
  recurring templates.

## 6. What staging still cannot do

- **No real email.** Sandbox outbox only; a real user cannot verify or reset
  without someone reading the outbox.
- **No backups, TLS renewal monitoring or log shipping** in the compose file —
  the host must provide them.
- **Paddle is not wired.** No checkout, no webhook handler, no keys.
- **Rate limits are per-process.** Fine for one container; a second replica
  would need a shared store (the counters already live in Postgres).
- **The product screens are still prototype data.** The ledger, members and
  audit APIs are real; the dashboard, sales and inventory screens are not
  connected to them yet.
