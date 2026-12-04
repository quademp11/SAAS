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
5. **A TLS terminator.** Caddy on the host with two lines of config is enough:
   it obtains and renews certificates for `staging.<your-domain>` and proxies
   to `127.0.0.1:3000`. The app container binds loopback only.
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
| `TRUSTED_PROXY` | `1` — set **only** when Caddy (or another proxy you control) is in front of the app and adds `x-forwarded-host` / `x-forwarded-proto` / `x-forwarded-for`. Leave it unset for direct access. |

With `TRUSTED_PROXY` unset the same-origin check compares `Origin` with the
`Host` header the client sent, and the client address for rate limiting is not
taken from `x-forwarded-for`. That is deliberate: those headers are supplied by
the caller, so trusting them without a proxy lets a forged request claim any
origin (bypassing the CSRF check) or spend someone else's rate limit. Turning it
on without a proxy in front is the same hole.

Email — staging is a sandbox until a real provider exists:

| Variable | Staging value |
| --- | --- |
| `EMAIL_PROVIDER` | `outbox` |
| `EMAIL_SANDBOX` | `1` (without it the production server refuses to start) |
| `EMAIL_OUTBOX_DIR` | `/var/lib/app/outbox` — mount it as a volume so messages survive a restart |
| `EMAIL_CRON_SECRET` | 32+ random characters; the cron endpoint refuses everything without it |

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
password → `app` starts on `127.0.0.1:3000`. Caddy is the only thing exposed.

Drain the email queue every minute, on the host:

```cron
* * * * * curl -fsS -X POST -H "x-email-cron-secret: $EMAIL_CRON_SECRET" \
  https://staging.<your-domain>/api/email/cron >/dev/null
```

## 4. Post-deploy checks — do all of them before calling staging "up"

1. `docker compose --env-file .env.staging -f docker-compose.staging.yml ps`
   shows `postgres`, `app` and both one-shot jobs exited 0.
2. `docker compose logs app` has no `Refusing to start` line.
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

## 5. What staging still cannot do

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
