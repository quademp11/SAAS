# SAAS

Postgres 17 + Next.js 15, with forced row-level security and `app_user` as the
only role the app connects with.

## Local development on Windows (no database installed)

You need:

- **Bun** (the app runs, tests and scripts with it). Check with `bun --version`.
- **Docker Desktop — optional.** If `docker compose version` works, the database
  runs in a container. Without Docker, a real PostgreSQL 17 server is downloaded
  as a dev dependency and runs from the project folder; nothing has to be
  installed system-wide, and `psql` is not needed.

Open **Git Bash** in the project folder.

```sh
bun install
bun run dev:db        # start the database, migrate, create app_user, seed a demo business
bun run dev           # in this or a second terminal: http://127.0.0.1:3000
```

`bun run dev:db` prints the URLs and keeps the database running in the
background. It writes `.env.local` (gitignored) so `bun run dev` needs no extra
variables.

| What | Where |
| --- | --- |
| App | http://127.0.0.1:3000 |
| Local email outbox | http://127.0.0.1:3000/dev/outbox |
| Database | `postgres://app_user:dev-only-app-password@127.0.0.1:5432/saas_dev` |
| Demo sign-in | `demo@example.test` / `demo-password-1234` |
| Demo business | Demo Trading LLC (AED) |

### What `dev:db` actually does

1. Starts PostgreSQL 17 — `docker-compose.dev.yml` when Docker is available,
   otherwise the embedded build. The embedded server is **development only**: it
   downloads official PostgreSQL binaries into `node_modules`, listens on
   loopback with fixed development credentials, and keeps its data in `.devdb/`
   (gitignored). Neither path is the staging or production deployment.
2. Applies `db/migrations/*.sql` as the owner role.
3. Runs `scripts/bootstrap-role.mjs` to give the non-owner `app_user` a login
   password (it still cannot bypass RLS).
4. Seeds one verified demo user and one business with its starter chart
   (`scripts/seed-dev.mjs`, idempotent).
5. Writes `DATABASE_URL`, the email sandbox settings and `EMAIL_CRON_SECRET` to
   `.env.local`, then prints the table above.

Other commands:

```sh
bun run dev:db:stop                 # stop the database, keep the data
bun scripts/dev-db.mjs --status     # is it running, and on which port
bun scripts/dev-db.mjs --reset      # delete .devdb and start a clean database
DEV_DB_PORT=5433 bun run dev:db     # use another port
```

The first embedded start takes a minute (it initialises a cluster); later
starts are a few seconds. The Postgres log is `.devdb/postgres.log`.

### Email in development

There is no real email delivery. Verification and reset messages are written to
`.outbox/` and shown at `/dev/outbox` after the queue worker runs:

```sh
curl -X POST -H "x-email-cron-secret: dev-email-cron-secret" \
  http://127.0.0.1:3000/api/email/cron
```

`bun run dev` loads `.env.local`, so the worker secret matches. Reading the link
from the outbox page is the only way to verify an account locally.

## The admin app (local)

The vendor admin app lives in `admin/` and is a separate deployment with its own
login, mandatory TOTP and its own database role. One command sets it up on
Windows or anything else:

```sh
bun run dev:admin      # database, admin_app role, first admin, admin/.env.local
cd admin && bun run dev
```

`bun run dev:admin` prints the admin URL (http://127.0.0.1:3200) and, when it
creates the first account, a password and TOTP secret **shown once**. Add the
`otpauth://` URI to an authenticator app before signing in. Running it again does
not create a second admin. Use `--email you@example.com` to choose the address
and `--skip-db` if the database is already up.

If an existing admin loses their password or authenticator:

```sh
cd admin
bun run admin:recover -- --email you@example.com --reset-totp --reset-password
```

That command needs `ADMIN_DATABASE_URL` (the `admin_app` role), refuses
production without `--allow-production`, revokes every session for that admin and
records the reset in `admin_events`. See `docs/staging-runbook.md` §5.

## The full auth journey

With `bun run dev:db` and `bun run dev` running:

```sh
bun run test:auth-e2e   # signup, outbox, verify, 2FA + recovery codes,
                        # recovery-code sign-in, sessions + revoke,
                        # forgot/reset, lockout
bun run test:a11y:account   # axe (2 themes × 3 widths) and a Tab pass on /account
```

Both scripts read `.env.local` themselves. Reports go to
`docs/a11y/account.json`.

## Tests

```sh
bun test                                        # PGlite (nothing installed)
bun run test:pg                                 # real PostgreSQL 17, throwaway cluster
```

`test:pg` starts its own PostgreSQL 17 cluster in a temp directory on a free
loopback port, runs the suite against it, then stops it and deletes it. The
real-Postgres run uses a throwaway schema per test process and connects as
`app_user`; it is the only run that exercises the `pg` driver, two concurrency
tests that are skipped on PGlite, and server-side timezone behaviour.

The development database is never touched: role passwords are cluster-wide, so
the harness refuses a cluster that also hosts `saas_dev` (or the database in
`DATABASE_URL`) and tells you to use `test:pg`. `TEST_DATABASE_URL` still works
for a dedicated test server, which is what CI uses for its service container.

## Other checks

```sh
bun run typecheck
bun run build        # needs the seven brand variables; see docs/staging-runbook.md
bun run test:e2e
bun run test:a11y
bun run test:keyboard
```

## Staging

`docs/staging-runbook.md` is the one path (Docker Compose on a VPS). Nothing is
deployed yet, and real email delivery does not exist.
