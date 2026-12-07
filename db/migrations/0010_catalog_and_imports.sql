-- Phase 1b-ii: customers, products, suppliers, imports, saved views and tags.
--
-- 0008 created deliberately small catalog tables because sample data and the
-- checklist needed real rows. This migration gives them the fields a business
-- actually edits, and adds the tenant tables the lists, import and undo need.
-- Every tenant table follows the 0001/0008 pattern: business_id, RLS forced,
-- policies scoped to app.business_id, writes only through app_user.

alter table customers
  add column if not exists address text not null default '',
  add column if not exists tax_number text not null default '',
  add column if not exists credit_limit_minor bigint not null default 0 check (credit_limit_minor >= 0),
  add column if not exists payment_terms_days smallint not null default 0
    check (payment_terms_days between 0 and 365),
  add column if not exists tags text[] not null default '{}',
  add column if not exists archived_at timestamptz,
  add column if not exists import_id uuid;

alter table products
  add column if not exists barcode text not null default '',
  add column if not exists track_stock boolean not null default false,
  add column if not exists variants jsonb not null default '[]'::jsonb,
  add column if not exists tags text[] not null default '{}',
  add column if not exists archived_at timestamptz,
  add column if not exists import_id uuid;

-- A SKU identifies one row inside one business. Empty SKUs are common (services,
-- quick adds), so they are excluded rather than made unique.
create unique index if not exists products_business_sku_idx
  on products (business_id, lower(sku)) where sku <> '';

create index if not exists customers_business_archived_idx on customers (business_id, archived_at);
create index if not exists products_business_archived_idx on products (business_id, archived_at);
create index if not exists customers_name_idx on customers (business_id, lower(name));
create index if not exists products_name_idx on products (business_id, lower(name));

-- ------------------------------------------------------------------- tags
create table if not exists business_tags (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 40),
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, name)
);

-- --------------------------------------------------------------- suppliers
create table if not exists suppliers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  phone text not null default '',
  email text not null default '',
  address text not null default '',
  notes text not null default '',
  archived_at timestamptz,
  import_id uuid,
  created_at timestamptz not null default now(),
  unique (business_id, id)
);
create index if not exists suppliers_business_idx on suppliers (business_id, lower(name));

-- 0008's field kinds stopped at select; 1b-ii also offers a yes/no field.
alter table business_custom_fields drop constraint if exists business_custom_fields_kind_check;
alter table business_custom_fields add constraint business_custom_fields_kind_check
  check (kind in ('text', 'number', 'date', 'select', 'checkbox'));

-- ----------------------------------------------------------------- imports
-- One row per committed import. `undo` removes only the rows this import
-- created (customers.import_id / products.import_id), never anything a person
-- typed afterwards.
create table if not exists imports (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  entity text not null check (entity in ('customers', 'products')),
  file_name text not null default '',
  mapping jsonb not null default '{}'::jsonb,
  total_rows integer not null default 0 check (total_rows >= 0),
  created_rows integer not null default 0 check (created_rows >= 0),
  status text not null default 'committed' check (status in ('committed', 'undone')),
  created_by_user_id uuid not null,
  created_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_by_user_id uuid,
  unique (business_id, id)
);
create index if not exists imports_business_idx on imports (business_id, created_at desc);

-- ------------------------------------------------------------ saved views
create table if not exists saved_views (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  user_id uuid not null,
  screen text not null check (screen in ('customers', 'products', 'suppliers')),
  name text not null check (length(btrim(name)) between 1 and 60),
  query jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, user_id, screen, name)
);

-- ------------------------------------------------------------- row security
alter table business_tags enable row level security;
alter table business_tags force row level security;
alter table suppliers enable row level security;
alter table suppliers force row level security;
alter table imports enable row level security;
alter table imports force row level security;
alter table saved_views enable row level security;
alter table saved_views force row level security;

drop policy if exists business_tags_tenant on business_tags;
create policy business_tags_tenant on business_tags for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists suppliers_tenant on suppliers;
create policy suppliers_tenant on suppliers for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists imports_tenant on imports;
create policy imports_tenant on imports for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists saved_views_tenant on saved_views;
create policy saved_views_tenant on saved_views for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

grant select, insert, update, delete on
  business_tags, suppliers, imports, saved_views
  to app_user;
