-- Single-use, hashed TOTP recovery codes. A code is generated once (when a user
-- enables 2FA), shown to them exactly once, and stored only as a SHA-256 hash.
-- Using it consumes the code and lets them sign in without the app.

create table if not exists recovery_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, code_hash)
);
create index if not exists recovery_codes_user_idx on recovery_codes (user_id, created_at desc);

alter table recovery_codes enable row level security;
alter table recovery_codes force row level security;

drop policy if exists recovery_codes_self on recovery_codes;
create policy recovery_codes_self on recovery_codes for select to app_user
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
drop policy if exists recovery_codes_insert on recovery_codes;
create policy recovery_codes_insert on recovery_codes for insert to app_user
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
drop policy if exists recovery_codes_capture on recovery_codes;
create policy recovery_codes_capture on recovery_codes for update to app_user
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);

drop trigger if exists recovery_codes_append_only on recovery_codes;
create trigger recovery_codes_append_only
  before update or delete on recovery_codes
  for each row execute function reject_mutation();

grant select, insert, update on recovery_codes to app_user;
revoke delete on recovery_codes from app_user;
