-- Phase 1b-i: onboarding, industry templates as data, sample data and the trial
-- clock.
--
-- Businesses already exist from Phase 1a. This migration adds the settings the
-- wizard collects, a draft for save-and-resume, the trial timestamps, and the
-- small set of catalog tables the first-run checklist and sample data need.
-- Everything tenant-owned follows the same rules as 0001: business_id on every
-- row, RLS enabled AND forced, policies scoped to the transaction-local
-- app.business_id, and no write path for a role outside app_user.

alter table businesses
  add column if not exists timezone text not null default 'Asia/Dubai',
  add column if not exists industry text not null default 'other',
  add column if not exists tax_inclusive boolean not null default false,
  add column if not exists fiscal_year_start_month smallint not null default 1
    check (fiscal_year_start_month between 1 and 12),
  add column if not exists invoice_number_format text not null default 'INV-{YYYY}-{SEQ:5}',
  add column if not exists date_format text not null default 'DD MMM YYYY',
  add column if not exists number_format text not null default '1,234.56',
  add column if not exists onboarding_step smallint not null default 1,
  add column if not exists onboarding_draft jsonb not null default '{}'::jsonb,
  add column if not exists onboarding_completed_at timestamptz,
  add column if not exists trial_started_at timestamptz,
  add column if not exists trial_ends_at timestamptz;

create index if not exists businesses_trial_idx on businesses (trial_ends_at);

-- ------------------------------------------------------------------ reference

create table if not exists business_tax_rates (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 40),
  rate_bp integer not null check (rate_bp between 0 and 10000),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, name)
);

create table if not exists business_categories (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 60),
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, name)
);

create table if not exists business_units (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 30),
  symbol text not null default '',
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, name)
);

create table if not exists business_modules (
  business_id uuid not null references businesses (id) on delete cascade,
  module text not null,
  enabled boolean not null default true,
  primary key (business_id, module)
);

create table if not exists business_custom_fields (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  entity text not null check (entity in ('customer', 'product', 'invoice')),
  label text not null check (length(btrim(label)) between 1 and 60),
  kind text not null check (kind in ('text', 'number', 'date', 'select')),
  options jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (business_id, id)
);

-- ------------------------------------------------------------ catalog basics
-- Deliberately small: 1b-ii builds the full catalog and sales screens. These
-- exist here because sample data and the first-run checklist need real rows.

create table if not exists customers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  phone text not null default '',
  email text not null default '',
  notes text not null default '',
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  unique (business_id, id)
);
create index if not exists customers_business_idx on customers (business_id, created_at);

create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  sku text not null default '',
  category_id uuid,
  unit text not null default '',
  price_minor bigint not null default 0 check (price_minor >= 0),
  cost_minor bigint not null default 0 check (cost_minor >= 0),
  tax_rate_id uuid,
  active boolean not null default true,
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  foreign key (business_id, category_id) references business_categories (business_id, id),
  foreign key (business_id, tax_rate_id) references business_tax_rates (business_id, id)
);
create index if not exists products_business_idx on products (business_id, created_at);

create table if not exists invoices (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  number text not null,
  customer_id uuid,
  issue_date date not null default current_date,
  status text not null default 'draft' check (status in ('draft', 'sent', 'paid', 'void')),
  subtotal_minor bigint not null default 0 check (subtotal_minor >= 0),
  tax_minor bigint not null default 0 check (tax_minor >= 0),
  total_minor bigint not null default 0 check (total_minor >= 0),
  currency char(3) not null,
  notes text not null default '',
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, number),
  foreign key (business_id, customer_id) references customers (business_id, id)
);
create index if not exists invoices_business_idx on invoices (business_id, created_at);

create table if not exists invoice_lines (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  invoice_id uuid not null,
  product_id uuid,
  description text not null,
  quantity integer not null default 1 check (quantity > 0),
  unit_price_minor bigint not null default 0 check (unit_price_minor >= 0),
  tax_rate_bp integer not null default 0 check (tax_rate_bp between 0 and 10000),
  line_total_minor bigint not null default 0 check (line_total_minor >= 0),
  foreign key (business_id, invoice_id) references invoices (business_id, id) on delete cascade,
  foreign key (business_id, product_id) references products (business_id, id)
);
create index if not exists invoice_lines_invoice_idx on invoice_lines (invoice_id);

-- ------------------------------------------------------------- row security

alter table business_tax_rates enable row level security;
alter table business_tax_rates force row level security;
alter table business_categories enable row level security;
alter table business_categories force row level security;
alter table business_units enable row level security;
alter table business_units force row level security;
alter table business_modules enable row level security;
alter table business_modules force row level security;
alter table business_custom_fields enable row level security;
alter table business_custom_fields force row level security;
alter table customers enable row level security;
alter table customers force row level security;
alter table products enable row level security;
alter table products force row level security;
alter table invoices enable row level security;
alter table invoices force row level security;
alter table invoice_lines enable row level security;
alter table invoice_lines force row level security;

drop policy if exists business_tax_rates_tenant on business_tax_rates;
create policy business_tax_rates_tenant on business_tax_rates for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists business_categories_tenant on business_categories;
create policy business_categories_tenant on business_categories for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists business_units_tenant on business_units;
create policy business_units_tenant on business_units for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists business_modules_tenant on business_modules;
create policy business_modules_tenant on business_modules for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists business_custom_fields_tenant on business_custom_fields;
create policy business_custom_fields_tenant on business_custom_fields for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists customers_tenant on customers;
create policy customers_tenant on customers for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists products_tenant on products;
create policy products_tenant on products for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists invoices_tenant on invoices;
create policy invoices_tenant on invoices for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists invoice_lines_tenant on invoice_lines;
create policy invoice_lines_tenant on invoice_lines for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

grant select, insert, update, delete on
  business_tax_rates, business_categories, business_units, business_modules,
  business_custom_fields, customers, products, invoices, invoice_lines
  to app_user;
