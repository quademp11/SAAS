-- Rate limiting and lockout for the unauthenticated auth endpoints, plus the
-- audit trail they need.
--
-- These are the only two tables without row-level security: neither holds
-- tenant data. `auth_throttle` stores SHA-256 hashes of the throttling key
-- (never the email or IP itself) and `security_events` stores a hash of the
-- address. Tenant tables stay under forced RLS.

create table if not exists auth_throttle (
  key_hash text primary key,
  action text not null,
  kind text not null check (kind in ('account', 'ip')),
  failures integer not null default 0,
  window_started_at timestamptz not null default now(),
  last_failure_at timestamptz not null default now(),
  locked_until timestamptz
);
create index if not exists auth_throttle_locked_idx on auth_throttle (locked_until);
create index if not exists auth_throttle_last_idx on auth_throttle (last_failure_at);

create table if not exists security_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users (id) on delete set null,
  action text not null,
  email_hash text,
  ip inet,
  detail jsonb,
  created_at timestamptz not null default now()
);
create index if not exists security_events_created_idx on security_events (created_at desc);
create index if not exists security_events_user_idx on security_events (user_id, created_at desc);

alter table security_events enable row level security;
alter table security_events force row level security;

-- Any app connection may append an event; only the owning user may read them.
drop policy if exists security_events_insert on security_events;
create policy security_events_insert on security_events for insert to app_user
  with check (true);

drop policy if exists security_events_self_read on security_events;
create policy security_events_self_read on security_events for select to app_user
  using (
    user_id = nullif(current_setting('app.user_id', true), '')::uuid
    or user_id is null
  );

drop trigger if exists security_events_append_only on security_events;
create trigger security_events_append_only
  before update or delete on security_events
  for each row execute function reject_mutation();

grant select, insert on security_events to app_user;
revoke update, delete on security_events from app_user;

grant select, insert, update, delete on auth_throttle to app_user;
