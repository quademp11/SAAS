# Security audit (Part C3)

## Scope

Review of everything built since Part 1b: tenancy, auth, permissions, money,
ledger, expenses, attachments, reports, exports, public invoice links and
statements.

## Endpoint policies

- Every route under `src/app/api/**/route.ts` has an entry in
  `ENDPOINT_POLICIES` (`src/server/rbac.ts`). `tests/permissions.test.ts`
  fails the build if a handler has no policy or a policy names a missing route.
- The matrix test checks every role against every endpoint.
- New in C3: `GET /api/businesses/:businessId/jobs/status` requires
  `jobs.read` (owner and admin only).

## Tenant isolation

- RLS is forced on every tenant table and the app connects as `app_user`.
- Search, import, export, reports, attachments, public invoice links and
  statements are scoped by `business_id` and verified by policy tests and
  `scripts/prove-rls.mjs`.
- Attachments are stored outside the web root and read only through a route
  that checks tenant and `business.read`.

## Rate limits

- Public invoice PDF link: `publicRateLimit` per (token hash, client address).
- Exports: `publicRateLimit` keyed by the exporting user.
- Auth endpoints: per-address and per-IP counters with exponential backoff.

## Secrets and tokens in logs

- Auth throttle stores only hashes; security events store hashes.
- Settings encryption key is never logged or stored in the database.
- Attachment storage keys are random UUIDs; filenames are sanitised.
- No verification or reset token is returned in any response.

## Virus-scan hook

- `scanAttachment` in `src/server/expense-attachments.ts` is a no-op hook that
  runs before an attachment is stored. Replace it with a real scanner before
  public launch; it must throw `ValidationError` to reject a file.
- Documented here and in the staging runbook.

## What a human reviewer should look at

1. `src/server/rbac.ts` — `ENDPOINT_POLICIES` and role permission lists.
2. `src/server/db.ts` and migrations — forced RLS and `app_user` grants.
3. `src/server/expense-attachments.ts` — size and storage limits, `scanAttachment`.
4. `src/server/public-rate-limit.ts` — export and public-link limits.
5. `src/app/api/public/invoices/[token]/pdf/route.ts` — public link handling.
6. `src/server/auth/throttle.ts` and `src/server/auth/service.ts` — auth flows.
7. `scripts/prove-rls.mjs` — run against a deployed database as `app_user`.
"