# Staging runbook (Phase 1a)

Staging is a single host running the app container, Postgres and two one-shot
jobs (migrate, bootstrap-role). No production, no real money, no real emails,
Paddle sandbox only later.

**Status: not deployed.** No host, domain or database credentials were
available when Phase 1a was built, so this runbook is the prepared path, not a
record of a completed deployment.

## Requirements

- Docker Engine with Compose v2, on a host you control.
- A staging hostname (for example `staging.example.com`) with TLS in front.
- Secrets kept in `.env.staging` on the host or in the provider's secret store.
  `.env.staging` is gitignored; `.env.example` lists the names only.

## Variables

Brand (all seven are required by the build and by startup):

| Variable | Example |
| --- | --- |
| `NEXT_PUBLIC_BRAND_DOMAIN` | `staging.example.com` |
| `NEXT_PUBLIC_SUPPORT_EMAIL` | `support@example.com` |
| `NEXT_PUBLIC_EMAIL_FROM` | `no-reply@example.com` |
| `NEXT_PUBLIC_LEGAL_ENTITY` | registered entity; the placeholder fails the build |
| `NEXT_PUBLIC_APP_URL` | `https://staging.example.com` |
| `AUTH_CALLBACK_URL` | `https://staging.example.com/api/auth/callback` |
| `PADDLE_WEBHOOK_URL` | `https://staging.example.com/api/webhooks/paddle` (sandbox only) |

Database:

| Variable | Purpose |
| --- | --- |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | the owner/migrator role |
| `APP_DB_PASSWORD` | 20+ characters; given to `app_user` by `bootstrap-role` |

`DATABASE_URL` is composed by the compose file, not typed by hand.

## First deploy

```sh
cp .env.example .env.staging   # fill in the values above
docker compose --env-file .env.staging -f docker-compose.staging.yml up -d --build
```

Order the stack enforces: Postgres healthy → `migrate` applies
`db/migrations/*.sql` as the owner → `bootstrap-role` gives `app_user` a login
password → `app` starts on `127.0.0.1:3000`.

The app reaches Postgres as `app_user`, which is NOLOGIN until the bootstrap
runs, has `NOBYPASSRLS`, and owns nothing. RLS is `FORCE`d on every table, so
even the table owner's policies apply.

## Post-deploy checks (must be done before calling staging "up")

1. `docker compose logs app` shows no environment error and the process is up.
2. `GET /api/auth/session` without a cookie returns 401 `unauthenticated`.
3. Sign up, verify, log in, log out through the API with `curl -c/-b`.
4. Create a business as user A and as user B; confirm A's session cannot read
   B's business, members or trial balance (404, not 403, for non-members).
5. `GET /trial-balance` after posting an entry returns rows summing to zero.
6. Confirm a wrong `Origin` header on `POST /api/businesses` is refused with 403.
7. Restart the app container and confirm sessions still resolve (sessions are
   in Postgres, not memory).

## What is not ready for staging traffic

- **Email delivery does not exist.** Verification and reset tokens are returned
  in the API response only outside production; in production they are withheld
  and there is no mailer yet, so a real user cannot complete verification or
  reset until Phase 1b.
- **No UI for auth.** Phase 1a ships the API only; the prototype screens are
  still mock data.
- **No rate limiting or lockout.** Password and TOTP guessing are unthrottled.
- **No backups, no TLS, no log shipping** in the compose file — the host must
  provide them.
- **Paddle is not wired.** No checkout, no webhook handler, no keys.

## Rollback

Images are built from the repo, so rollback is a redeploy of the previous
commit. Migrations are forward-only in this phase: `0001_foundation.sql` only
creates objects. Take a `pg_dump` before applying a new migration that alters
or drops anything.
