-- Platform settings: typed registry in code, immutable versions in the database.
--
-- The product app connects as `app_user` and may only read: SELECT on the
-- versions and the active pointer, so the runtime read path works. It cannot
-- insert, update or delete anything here. Writes belong to the admin app's role
-- (`admin_app`, created below, nologin until its own deployment exists) and go
-- through the audited service in src/server/settings/store.ts.
--
-- Secret values are stored as AES-256-GCM ciphertext produced by
-- src/server/settings/crypto.ts with a key that exists only in the host's
-- environment. There is deliberately no table column, view or function that
-- decrypts anything: decryption happens in the app process.

create table if not exists platform_setting_versions (
  id uuid primary key default gen_random_uuid(),
  key text not null,
  version integer not null check (version > 0),
  value jsonb not null,
  is_secret boolean not null default false,
  created_by_admin uuid,
  reason text not null check (length(btrim(reason)) >= 5),
  previous_version integer,
  created_at timestamptz not null default now(),
  unique (key, version)
);

create table if not exists platform_settings_active (
  key text primary key,
  version integer not null,
  updated_at timestamptz not null default now(),
  foreign key (key, version) references platform_setting_versions (key, version)
);

-- One row per publish or rollback. Values are never copied here; only the kind
-- of value, so an audit reader learns that a secret changed, not what it is.
create table if not exists platform_setting_audit (
  id uuid primary key default gen_random_uuid(),
  key text not null,
  version integer not null,
  previous_version integer,
  action text not null check (action in ('publish', 'rollback')),
  value_kind text not null check (value_kind in ('public', 'server', 'secret')),
  actor_admin uuid,
  reason text not null,
  created_at timestamptz not null default now()
);

-- Results of the check buttons. A dangerous setting cannot be published
-- without a recent pass (see store.ts), so this is not decoration.
create table if not exists platform_setting_checks (
  id uuid primary key default gen_random_uuid(),
  key text not null,
  kind text not null,
  ok boolean not null,
  detail text,
  ran_by_admin uuid,
  ran_at timestamptz not null default now()
);

create index if not exists platform_setting_checks_recent_idx
  on platform_setting_checks (key, kind, ran_at desc);

-- Versions and the audit trail are append-only, like every other history table
-- here. Rollback writes a new version; nothing is rewritten.
drop trigger if exists platform_setting_versions_append_only on platform_setting_versions;
create trigger platform_setting_versions_append_only
  before update or delete on platform_setting_versions
  for each row execute function reject_mutation();

drop trigger if exists platform_setting_audit_append_only on platform_setting_audit;
create trigger platform_setting_audit_append_only
  before update or delete on platform_setting_audit
  for each row execute function reject_mutation();

-- The product app: read-only, and only for the values it serves.
grant select on platform_setting_versions, platform_settings_active to app_user;
revoke insert, update, delete on platform_setting_versions from app_user;
revoke insert, update, delete on platform_settings_active from app_user;
revoke all on platform_setting_audit, platform_setting_checks from app_user;

-- The admin app's own role. It exists here so grants are in one place and the
-- first admin deployment does not need a migration to be useful; it cannot log
-- in until bootstrap gives it a password.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'admin_app') then
    create role admin_app nologin noinherit nosuperuser nobypassrls;
  end if;
end
$$;

grant usage on schema public to admin_app;
grant select, insert on platform_setting_versions to admin_app;
grant select, insert, update on platform_settings_active to admin_app;
grant select, insert on platform_setting_audit to admin_app;
grant select, insert on platform_setting_checks to admin_app;
revoke update, delete on platform_setting_versions from admin_app;
revoke update, delete on platform_setting_audit from admin_app;
revoke update, delete on platform_setting_checks from admin_app;
