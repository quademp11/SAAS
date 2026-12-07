-- Phase 1b-i fix: sample data is shaped by the chosen industry.
--
-- A template's custom fields need a stable key so a sample row can carry a
-- value for one (a pharmacy batch number, an expiry date) without depending on
-- the translated label. Customers and products gain a JSON bag keyed by that
-- key; the salon template also starts with staff, so there is a small tenant
-- table for them. Everything follows the same tenant rules as 0001/0008.

alter table business_custom_fields
  add column if not exists key text not null default '';

-- Existing rows (only ever created by the 1b-i templates) get a key derived
-- from their label, which is what the template id would have produced.
update business_custom_fields
  set key = lower(regexp_replace(btrim(label), '[^a-zA-Z0-9]+', '_', 'g'))
  where key = '';

create unique index if not exists business_custom_fields_key_idx
  on business_custom_fields (business_id, entity, key);

alter table customers
  add column if not exists custom_fields jsonb not null default '{}'::jsonb;

alter table products
  add column if not exists custom_fields jsonb not null default '{}'::jsonb;

create table if not exists business_staff (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  role text not null default '',
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  unique (business_id, id)
);
create index if not exists business_staff_business_idx on business_staff (business_id);

alter table business_staff enable row level security;
alter table business_staff force row level security;

drop policy if exists business_staff_tenant on business_staff;
create policy business_staff_tenant on business_staff for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

grant select, insert, update, delete on business_staff to app_user;
