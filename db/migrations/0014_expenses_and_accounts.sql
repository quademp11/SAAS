-- Phase 1d: expenses and money accounts.
--
-- An expense is money that left a cash, bank or wallet account. It posts one
-- balanced journal entry in the same transaction: the expense account (plus the
-- tax account when the tax is recoverable) is debited and the money account is
-- credited. Once posted an expense cannot be edited or deleted; a reversal is a
-- new row that points at the row it reverses.
--
-- Recurring templates are run by a protected cron route. A run is identified by
-- (template, period), so a retry cannot create a second expense for the same
-- period.
--
-- Money accounts are ordinary asset accounts. Opening balances and transfers
-- between accounts are append-only documents, each with its own journal entry.

alter table businesses
  add column if not exists expense_approval_threshold_minor bigint not null default 0
    check (expense_approval_threshold_minor >= 0),
  add column if not exists expense_tax_recoverable boolean not null default true;

-- A wallet is a money account like cash and bank. Older businesses get one too.
insert into accounts (business_id, code, name, type, normal_side)
select b.id, '1020', 'Wallet', 'asset', 'debit'
  from businesses b
 where not exists (
   select 1 from accounts a where a.business_id = b.id and a.code = '1020'
 );

-- ------------------------------------------------------- expense categories
create table if not exists expense_categories (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 60),
  account_id uuid not null,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, name),
  foreign key (business_id, account_id) references accounts (business_id, id)
);

-- Every business starts with one category, so the first expense has a home.
insert into expense_categories (business_id, name, account_id)
select b.id, 'General expenses',
       (select id from accounts where business_id = b.id and code = '6000')
  from businesses b
 where exists (select 1 from accounts a where a.business_id = b.id and a.code = '6000')
   and not exists (select 1 from expense_categories c where c.business_id = b.id);

-- ---------------------------------------------------------------- expenses
create table if not exists expenses (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  spent_on date not null,
  category_id uuid not null,
  payee text not null default '',
  description text not null default '',
  reference text not null default '',
  notes text not null default '',
  -- `amount_minor` is the money that left the account, tax included.
  amount_minor bigint not null check (amount_minor > 0),
  tax_rate_bp integer not null default 0 check (tax_rate_bp between 0 and 10000),
  tax_minor bigint not null default 0 check (tax_minor >= 0),
  net_minor bigint not null default 0 check (net_minor >= 0),
  tax_recoverable boolean not null default true,
  account_id uuid not null,
  status text not null default 'posted' check (status in ('pending', 'posted', 'rejected')),
  rejection_reason text not null default '',
  journal_entry_id uuid,
  reverses_expense_id uuid,
  recurring_template_id uuid,
  period_key text,
  approved_by_user_id uuid,
  approved_at timestamptz,
  idempotency_key text,
  created_by_user_id uuid not null,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  check (net_minor + tax_minor = amount_minor),
  foreign key (business_id, category_id) references expense_categories (business_id, id),
  foreign key (business_id, account_id) references accounts (business_id, id),
  foreign key (business_id, journal_entry_id) references journal_entries (business_id, id),
  foreign key (business_id, reverses_expense_id) references expenses (business_id, id)
);
create unique index if not exists expenses_idempotency_idx
  on expenses (business_id, idempotency_key) where idempotency_key is not null;
create unique index if not exists expenses_reversal_idx
  on expenses (business_id, reverses_expense_id) where reverses_expense_id is not null;
create unique index if not exists expenses_recurring_period_idx
  on expenses (business_id, recurring_template_id, period_key) where recurring_template_id is not null;
create index if not exists expenses_business_date_idx
  on expenses (business_id, spent_on desc);
create index if not exists expenses_category_idx
  on expenses (business_id, category_id);

-- Append-only once it is posted. A pending expense may become posted or
-- rejected; nothing else about it may change, and no row is ever deleted.
create or replace function expenses_guard_posted() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'an expense cannot be deleted; reverse it instead';
  end if;

  if old.status <> 'pending' then
    raise exception 'a posted expense cannot be edited; reverse it instead';
  end if;
  if new.status not in ('posted', 'rejected') then
    raise exception 'a pending expense can only be approved or rejected';
  end if;

  if new.business_id is distinct from old.business_id
     or new.spent_on is distinct from old.spent_on
     or new.category_id is distinct from old.category_id
     or new.payee is distinct from old.payee
     or new.description is distinct from old.description
     or new.reference is distinct from old.reference
     or new.notes is distinct from old.notes
     or new.amount_minor is distinct from old.amount_minor
     or new.tax_rate_bp is distinct from old.tax_rate_bp
     or new.tax_minor is distinct from old.tax_minor
     or new.net_minor is distinct from old.net_minor
     or new.tax_recoverable is distinct from old.tax_recoverable
     or new.account_id is distinct from old.account_id
     or new.rejection_reason is distinct from old.rejection_reason
     or new.reverses_expense_id is distinct from old.reverses_expense_id
     or new.recurring_template_id is distinct from old.recurring_template_id
     or new.period_key is distinct from old.period_key
     or new.created_by_user_id is distinct from old.created_by_user_id
  then
    raise exception 'only the approval of a pending expense may change';
  end if;

  return new;
end
$$;

drop trigger if exists expenses_guard on expenses;
create trigger expenses_guard
  before update or delete on expenses
  for each row execute function expenses_guard_posted();

-- ------------------------------------------------------------- attachments
create table if not exists expense_attachments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  expense_id uuid not null,
  -- The name the owner uploaded, already stripped of any path.
  filename text not null check (length(btrim(filename)) between 1 and 200),
  content_type text not null check (content_type in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
  size_bytes bigint not null check (size_bytes > 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  -- Random, never derived from the upload name.
  storage_key text not null unique,
  created_by_user_id uuid not null,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  foreign key (business_id, expense_id) references expenses (business_id, id)
);
create index if not exists expense_attachments_expense_idx
  on expense_attachments (business_id, expense_id);
create index if not exists expense_attachments_sha_idx
  on expense_attachments (business_id, sha256);

-- ------------------------------------------------------- account documents
create table if not exists account_opening_balances (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  account_id uuid not null,
  as_of_date date not null,
  amount_minor bigint not null check (amount_minor > 0),
  -- Written just after the document row, inside the same transaction.
  journal_entry_id uuid,
  idempotency_key text,
  created_by_user_id uuid not null,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, account_id),
  foreign key (business_id, account_id) references accounts (business_id, id),
  foreign key (business_id, journal_entry_id) references journal_entries (business_id, id)
);

create table if not exists account_transfers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  from_account_id uuid not null,
  to_account_id uuid not null,
  amount_minor bigint not null check (amount_minor > 0),
  transferred_on date not null,
  reference text not null default '',
  journal_entry_id uuid,
  idempotency_key text,
  created_by_user_id uuid not null,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  check (from_account_id <> to_account_id),
  foreign key (business_id, from_account_id) references accounts (business_id, id),
  foreign key (business_id, to_account_id) references accounts (business_id, id),
  foreign key (business_id, journal_entry_id) references journal_entries (business_id, id)
);
create unique index if not exists account_transfers_idempotency_idx
  on account_transfers (business_id, idempotency_key) where idempotency_key is not null;
create index if not exists account_transfers_date_idx
  on account_transfers (business_id, transferred_on desc);

-- ------------------------------------------------------ recurring templates
create table if not exists expense_templates (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  category_id uuid not null,
  payee text not null default '',
  description text not null default '',
  reference text not null default '',
  notes text not null default '',
  amount_minor bigint not null check (amount_minor > 0),
  tax_rate_bp integer not null default 0 check (tax_rate_bp between 0 and 10000),
  tax_recoverable boolean not null default true,
  account_id uuid not null,
  frequency text not null check (frequency in ('daily', 'weekly', 'monthly', 'yearly')),
  starts_on date not null,
  next_run_on date not null,
  active boolean not null default true,
  last_run_on date,
  last_error text not null default '',
  failure_count integer not null default 0 check (failure_count >= 0),
  created_by_user_id uuid not null,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  foreign key (business_id, category_id) references expense_categories (business_id, id),
  foreign key (business_id, account_id) references accounts (business_id, id)
);
create index if not exists expense_templates_due_idx
  on expense_templates (business_id, next_run_on) where active;

-- --------------------------------------------------------- append-only guard
create or replace function expense_documents_are_append_only()
returns trigger
language plpgsql as $$
begin
  raise exception 'an expense document cannot be changed or deleted';
end
$$;

drop trigger if exists expense_attachments_append_only on expense_attachments;
create trigger expense_attachments_append_only
  before update or delete on expense_attachments
  for each row execute function expense_documents_are_append_only();

-- An opening balance or a transfer is written first and gets its journal
-- entry a moment later, in the same transaction. That one link is the only
-- change either row ever accepts; nothing else moves, and nothing is deleted.
create or replace function account_documents_link_entry()
returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'an account document cannot be deleted';
  end if;
  if old.journal_entry_id is not null then
    raise exception 'an account document cannot be changed';
  end if;
  if (to_jsonb(old) - 'journal_entry_id') <> (to_jsonb(new) - 'journal_entry_id') then
    raise exception 'only the journal link of a new account document may be set';
  end if;
  return new;
end
$$;

drop trigger if exists account_opening_balances_append_only on account_opening_balances;
create trigger account_opening_balances_append_only
  before update or delete on account_opening_balances
  for each row execute function account_documents_link_entry();

drop trigger if exists account_transfers_append_only on account_transfers;
create trigger account_transfers_append_only
  before update or delete on account_transfers
  for each row execute function account_documents_link_entry();

-- ------------------------------------------------------------ row security
alter table expense_categories enable row level security;
alter table expense_categories force row level security;
alter table expenses enable row level security;
alter table expenses force row level security;
alter table expense_attachments enable row level security;
alter table expense_attachments force row level security;
alter table account_opening_balances enable row level security;
alter table account_opening_balances force row level security;
alter table account_transfers enable row level security;
alter table account_transfers force row level security;
alter table expense_templates enable row level security;
alter table expense_templates force row level security;

drop policy if exists expense_categories_tenant on expense_categories;
create policy expense_categories_tenant on expense_categories for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists expenses_tenant on expenses;
create policy expenses_tenant on expenses for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists expense_attachments_tenant on expense_attachments;
create policy expense_attachments_tenant on expense_attachments for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists account_opening_balances_tenant on account_opening_balances;
create policy account_opening_balances_tenant on account_opening_balances for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists account_transfers_tenant on account_transfers;
create policy account_transfers_tenant on account_transfers for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists expense_templates_tenant on expense_templates;
create policy expense_templates_tenant on expense_templates for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

grant select, insert, update on expense_categories to app_user;
grant select, insert, update on expenses to app_user;
grant select, insert on expense_attachments to app_user;
grant select, insert on account_opening_balances to app_user;
grant select, insert on account_transfers to app_user;
grant select, insert, update on expense_templates to app_user;
revoke delete on expense_categories from app_user;
revoke delete on expenses from app_user;
revoke update, delete on expense_attachments from app_user;
revoke update, delete on account_opening_balances from app_user;
revoke update, delete on account_transfers from app_user;
grant update (journal_entry_id) on account_opening_balances to app_user;
grant update (journal_entry_id) on account_transfers to app_user;
