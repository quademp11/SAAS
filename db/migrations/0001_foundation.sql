-- Phase 1a foundation: tenancy, auth, audit and the double-entry ledger.
-- Run as the database owner/migrator. The app connects as app_user, which is
-- NOT the owner, is not a superuser and cannot bypass RLS.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_user') then
    create role app_user nologin noinherit nosuperuser nobypassrls;
  end if;
end
$$;

-- ---------------------------------------------------------------- identity

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  password_hash text not null,
  email_verified_at timestamptz,
  totp_secret text,
  totp_enabled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists users_email_lower_key on users (lower(email));

create table if not exists sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_seen_at timestamptz not null default now(),
  ip inet,
  user_agent text,
  created_at timestamptz not null default now()
);
create index if not exists sessions_user_idx on sessions (user_id);

create table if not exists email_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  purpose text not null check (purpose in ('verify_email', 'reset_password')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists email_tokens_user_idx on email_tokens (user_id);

-- ---------------------------------------------------------------- tenancy

create table if not exists businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  country char(2) not null default 'AE',
  currency char(3) not null default 'AED',
  created_by uuid not null references users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists businesses_tenant_key on businesses (id);

create table if not exists memberships (
  business_id uuid not null references businesses (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'manager', 'sales', 'accountant', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (business_id, user_id)
);
create index if not exists memberships_user_idx on memberships (user_id);

create table if not exists audit_log (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  actor_user_id uuid references users (id),
  action text not null,
  entity text not null,
  entity_id uuid,
  before jsonb,
  after jsonb,
  ip inet,
  created_at timestamptz not null default now()
);
create index if not exists audit_log_business_idx on audit_log (business_id, created_at desc);

-- ---------------------------------------------------------------- ledger

create table if not exists accounts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  code text not null,
  name text not null,
  type text not null check (type in ('asset', 'liability', 'equity', 'revenue', 'expense')),
  normal_side text not null check (normal_side in ('debit', 'credit')),
  created_at timestamptz not null default now(),
  unique (business_id, code),
  unique (business_id, id)
);

create table if not exists number_sequences (
  business_id uuid not null references businesses (id) on delete cascade,
  scope text not null,
  next_value bigint not null default 1,
  primary key (business_id, scope)
);

create table if not exists journal_entries (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  entry_no bigint not null,
  entry_date date not null,
  memo text not null default '',
  source_type text not null,
  source_id uuid,
  reverses_entry_id uuid,
  idempotency_key text,
  posted_by uuid not null references users (id),
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, entry_no),
  unique (business_id, idempotency_key),
  foreign key (business_id, reverses_entry_id) references journal_entries (business_id, id)
);

create table if not exists journal_lines (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  entry_id uuid not null,
  account_id uuid not null,
  debit_minor bigint not null default 0 check (debit_minor >= 0),
  credit_minor bigint not null default 0 check (credit_minor >= 0),
  currency char(3) not null,
  created_at timestamptz not null default now(),
  check ((debit_minor = 0) <> (credit_minor = 0)),
  foreign key (business_id, entry_id) references journal_entries (business_id, id),
  foreign key (business_id, account_id) references accounts (business_id, id)
);
create index if not exists journal_lines_entry_idx on journal_lines (entry_id);
create index if not exists journal_lines_account_idx on journal_lines (business_id, account_id);

-- ------------------------------------------------------- append-only rules

create or replace function reject_mutation() returns trigger
language plpgsql as $$
begin
  raise exception '% is append-only; post a reversing entry instead', TG_TABLE_NAME
    using errcode = 'restrict_violation';
end
$$;

drop trigger if exists journal_entries_append_only on journal_entries;
create trigger journal_entries_append_only
  before update or delete on journal_entries
  for each row execute function reject_mutation();

drop trigger if exists journal_lines_append_only on journal_lines;
create trigger journal_lines_append_only
  before update or delete on journal_lines
  for each row execute function reject_mutation();

drop trigger if exists audit_log_append_only on audit_log;
create trigger audit_log_append_only
  before update or delete on audit_log
  for each row execute function reject_mutation();

-- Balance is checked at commit, after the lines have been inserted.
create or replace function assert_journal_balanced() returns trigger
language plpgsql as $$
declare
  total_debit bigint;
  total_credit bigint;
  line_count integer;
begin
  select coalesce(sum(debit_minor), 0), coalesce(sum(credit_minor), 0), count(*)
    into total_debit, total_credit, line_count
    from journal_lines where entry_id = NEW.id;

  if line_count < 2 then
    raise exception 'journal entry % needs at least two lines', NEW.id;
  end if;
  if total_debit <> total_credit then
    raise exception 'journal entry % is unbalanced (debit %, credit %)', NEW.id, total_debit, total_credit;
  end if;
  return NEW;
end
$$;

drop trigger if exists journal_entries_balanced on journal_entries;
create constraint trigger journal_entries_balanced
  after insert on journal_entries
  deferrable initially deferred
  for each row execute function assert_journal_balanced();

-- ------------------------------------------------------------- row security

alter table users enable row level security;
alter table users force row level security;
alter table sessions enable row level security;
alter table sessions force row level security;
alter table email_tokens enable row level security;
alter table email_tokens force row level security;
alter table businesses enable row level security;
alter table businesses force row level security;
alter table memberships enable row level security;
alter table memberships force row level security;
alter table audit_log enable row level security;
alter table audit_log force row level security;
alter table accounts enable row level security;
alter table accounts force row level security;
alter table number_sequences enable row level security;
alter table number_sequences force row level security;
alter table journal_entries enable row level security;
alter table journal_entries force row level security;
alter table journal_lines enable row level security;
alter table journal_lines force row level security;

-- Identity: a session may read its own user; the login step may look up the
-- one email it was given. There is no "select all users" path for the app role.
drop policy if exists users_self on users;
create policy users_self on users for select to app_user
  using (
    id = nullif(current_setting('app.user_id', true), '')::uuid
    or lower(email) = lower(nullif(current_setting('app.login_email', true), ''))
  );
drop policy if exists users_insert on users;
create policy users_insert on users for insert to app_user
  with check (id = nullif(current_setting('app.user_id', true), '')::uuid);
drop policy if exists users_update on users;
create policy users_update on users for update to app_user
  using (id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (id = nullif(current_setting('app.user_id', true), '')::uuid);

drop policy if exists sessions_self on sessions;
create policy sessions_self on sessions for select to app_user
  using (
    user_id = nullif(current_setting('app.user_id', true), '')::uuid
    or token_hash = nullif(current_setting('app.session_token_hash', true), '')
  );
drop policy if exists sessions_insert on sessions;
create policy sessions_insert on sessions for insert to app_user
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
drop policy if exists sessions_update on sessions;
create policy sessions_update on sessions for update to app_user
  using (
    user_id = nullif(current_setting('app.user_id', true), '')::uuid
    or token_hash = nullif(current_setting('app.session_token_hash', true), '')
  )
  with check (
    user_id = nullif(current_setting('app.user_id', true), '')::uuid
    or token_hash = nullif(current_setting('app.session_token_hash', true), '')
  );
drop policy if exists sessions_delete on sessions;
create policy sessions_delete on sessions for delete to app_user
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid);

drop policy if exists email_tokens_self on email_tokens;
create policy email_tokens_self on email_tokens for select to app_user
  using (
    user_id = nullif(current_setting('app.user_id', true), '')::uuid
    or token_hash = nullif(current_setting('app.email_token_hash', true), '')
  );
drop policy if exists email_tokens_insert on email_tokens;
create policy email_tokens_insert on email_tokens for insert to app_user
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
drop policy if exists email_tokens_update on email_tokens;
create policy email_tokens_update on email_tokens for update to app_user
  using (
    user_id = nullif(current_setting('app.user_id', true), '')::uuid
    or token_hash = nullif(current_setting('app.email_token_hash', true), '')
  )
  with check (
    user_id = nullif(current_setting('app.user_id', true), '')::uuid
    or token_hash = nullif(current_setting('app.email_token_hash', true), '')
  );

-- A user may read the businesses they belong to before a business context is
-- set (needed for the business switcher).
drop policy if exists businesses_member_read on businesses;
create policy businesses_member_read on businesses for select to app_user
  using (
    exists (
      select 1 from memberships m
      where m.business_id = businesses.id
        and m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
    )
  );

-- Co-members of the active business may see each other (member list,
-- "assigned to"). Nobody outside the business is visible.
drop policy if exists users_co_member_read on users;
create policy users_co_member_read on users for select to app_user
  using (
    exists (
      select 1 from memberships m
      where m.user_id = users.id
        and m.business_id = nullif(current_setting('app.business_id', true), '')::uuid
    )
  );

-- Tenancy: every tenant table is filtered by the transaction-local business id.
drop policy if exists businesses_tenant on businesses;
create policy businesses_tenant on businesses for all to app_user
  using (id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (id = nullif(current_setting('app.business_id', true), '')::uuid);

-- A user may always see their own memberships (business switcher), but writes
-- only inside the active business.
drop policy if exists memberships_tenant_select on memberships;
create policy memberships_tenant_select on memberships for select to app_user
  using (
    business_id = nullif(current_setting('app.business_id', true), '')::uuid
    or user_id = nullif(current_setting('app.user_id', true), '')::uuid
  );
drop policy if exists memberships_tenant_write on memberships;
create policy memberships_tenant_write on memberships for insert to app_user
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);
drop policy if exists memberships_tenant_update on memberships;
create policy memberships_tenant_update on memberships for update to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);
drop policy if exists memberships_tenant_delete on memberships;
create policy memberships_tenant_delete on memberships for delete to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists audit_log_tenant on audit_log;
create policy audit_log_tenant on audit_log for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists accounts_tenant on accounts;
create policy accounts_tenant on accounts for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists number_sequences_tenant on number_sequences;
create policy number_sequences_tenant on number_sequences for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists journal_entries_tenant on journal_entries;
create policy journal_entries_tenant on journal_entries for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists journal_lines_tenant on journal_lines;
create policy journal_lines_tenant on journal_lines for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

-- ---------------------------------------------------------------- grants

grant usage on schema public to app_user;
grant select, insert, update, delete on
  users, sessions, email_tokens, businesses, memberships, audit_log,
  accounts, number_sequences, journal_entries, journal_lines
  to app_user;

-- Financial history is append-only for the app role as well as by trigger.
revoke update, delete on journal_entries, journal_lines, audit_log from app_user;
