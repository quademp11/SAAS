-- The admin app's own identity. Separate from the product's users, sessions and
-- cookie, as docs/saas-plan.md §8.1 requires.
--
-- Nothing here is tenant data, so there is no row-level security: the tables are
-- reachable only by `admin_app`, and `app_user` (the product app) has no grant
-- at all. A product business owner — even one with 2FA — therefore cannot read
-- or write these rows, and the settings engine also refuses an actor that is not
-- a live admin session (src/server/settings/store.ts).

create table if not exists admin_users (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  password_hash text not null,
  -- TOTP needs the secret in plaintext to verify codes, exactly like the
  -- product's users.totp_secret. It is never returned by any screen.
  totp_secret text not null,
  totp_enrolled_at timestamptz,
  role text not null check (role in ('owner', 'support', 'finance', 'viewer')),
  disabled_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists admin_users_email_lower_key on admin_users (lower(email));

create table if not exists admin_sessions (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references admin_users (id) on delete cascade,
  token_hash text not null unique,
  -- 8 hours absolute and 30 minutes idle, both enforced on read.
  expires_at timestamptz not null,
  idle_expires_at timestamptz not null,
  -- Set only after the TOTP code was accepted for this login.
  totp_verified_at timestamptz,
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  ip inet,
  user_agent text,
  created_at timestamptz not null default now()
);
create index if not exists admin_sessions_user_idx on admin_sessions (admin_user_id);

-- Every admin login, publish, rollback, check and bootstrap. Append-only.
create table if not exists admin_events (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid,
  action text not null,
  detail text,
  ip inet,
  created_at timestamptz not null default now()
);
create index if not exists admin_events_created_idx on admin_events (created_at desc);

drop trigger if exists admin_events_append_only on admin_events;
create trigger admin_events_append_only
  before update or delete on admin_events
  for each row execute function reject_mutation();

revoke all on admin_users, admin_sessions, admin_events from app_user;

grant select, insert, update on admin_users, admin_sessions to admin_app;
grant select, insert on admin_events to admin_app;
revoke update, delete on admin_events from admin_app;

-- Login lockout uses the same throttle table as the product's login.
grant select, insert, update, delete on auth_throttle to admin_app;

-- The first admin account is created by admin/scripts/bootstrap-admin.mjs, never
-- by a signup form: there is no public registration route anywhere.
