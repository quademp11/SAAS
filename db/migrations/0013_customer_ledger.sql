-- Phase 1c-ii part A: the customer ledger.
--
-- Opening balances (migrating from a notebook) and bad-debt write-offs are
-- append-only documents: each one posts a balanced journal entry in the same
-- transaction, and a reversal is a new row that points at the row it reverses.
-- Neither table has an update or delete path for the app role.
--
-- The credit limit is enforced by the business, not stored per movement: one
-- setting says whether a sale over the limit is allowed, warned about, or
-- refused (with an explicit, audited override).

alter table businesses
  add column if not exists credit_limit_mode text not null default 'warn'
    check (credit_limit_mode in ('off', 'warn', 'block')),
  add column if not exists bad_debt_account_id uuid;

-- The queue grows two kinds of mail here: an invoice and a reminder.
alter table email_queue drop constraint if exists email_queue_template_check;
alter table email_queue add constraint email_queue_template_check
  check (template in ('verification', 'reset', 'invoice', 'reminder'));

-- Every business gets a bad-debt account, including ones created before this
-- migration. It is an expense: a write-off is money the business will not see.
insert into accounts (business_id, code, name, type, normal_side)
select b.id, '6400', 'Bad debts', 'expense', 'debit'
  from businesses b
 where not exists (
   select 1 from accounts a where a.business_id = b.id and a.code = '6400'
 );

update businesses b
   set bad_debt_account_id = (
     select a.id from accounts a where a.business_id = b.id and a.code = '6400'
   )
 where b.bad_debt_account_id is null;

create table if not exists customer_opening_balances (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  customer_id uuid not null,
  as_of_date date not null,
  amount_minor bigint not null check (amount_minor > 0),
  reason text not null check (length(btrim(reason)) between 1 and 200),
  journal_entry_id uuid not null,
  idempotency_key text,
  created_by_user_id uuid not null,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  foreign key (business_id, customer_id) references customers (business_id, id),
  foreign key (business_id, journal_entry_id) references journal_entries (business_id, id)
);
create unique index if not exists customer_opening_balances_idempotency_idx
  on customer_opening_balances (business_id, idempotency_key) where idempotency_key is not null;
create index if not exists customer_opening_balances_customer_idx
  on customer_opening_balances (business_id, customer_id, as_of_date);

create table if not exists customer_write_offs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  customer_id uuid not null,
  written_off_on date not null,
  amount_minor bigint not null check (amount_minor > 0),
  reason text not null check (length(btrim(reason)) between 1 and 200),
  journal_entry_id uuid not null,
  reverses_write_off_id uuid,
  idempotency_key text,
  created_by_user_id uuid not null,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  foreign key (business_id, customer_id) references customers (business_id, id),
  foreign key (business_id, journal_entry_id) references journal_entries (business_id, id),
  foreign key (business_id, reverses_write_off_id) references customer_write_offs (business_id, id)
);
create unique index if not exists customer_write_offs_reversal_idx
  on customer_write_offs (business_id, reverses_write_off_id) where reverses_write_off_id is not null;
create unique index if not exists customer_write_offs_idempotency_idx
  on customer_write_offs (business_id, idempotency_key) where idempotency_key is not null;
create index if not exists customer_write_offs_customer_idx
  on customer_write_offs (business_id, customer_id, written_off_on);

-- Append-only, like the journal itself.
create or replace function customer_ledger_documents_are_append_only()
returns trigger
language plpgsql
as $$
begin
  raise exception 'A customer ledger document cannot be changed or deleted';
end;
$$;

drop trigger if exists customer_opening_balances_append_only on customer_opening_balances;
create trigger customer_opening_balances_append_only
  before update or delete on customer_opening_balances
  for each row execute function customer_ledger_documents_are_append_only();

drop trigger if exists customer_write_offs_append_only on customer_write_offs;
create trigger customer_write_offs_append_only
  before update or delete on customer_write_offs
  for each row execute function customer_ledger_documents_are_append_only();

alter table customer_opening_balances enable row level security;
alter table customer_opening_balances force row level security;
alter table customer_write_offs enable row level security;
alter table customer_write_offs force row level security;

drop policy if exists customer_opening_balances_tenant on customer_opening_balances;
create policy customer_opening_balances_tenant on customer_opening_balances for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists customer_write_offs_tenant on customer_write_offs;
create policy customer_write_offs_tenant on customer_write_offs for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

grant select, insert on customer_opening_balances to app_user;
grant select, insert on customer_write_offs to app_user;
revoke update, delete on customer_opening_balances from app_user;
revoke update, delete on customer_write_offs from app_user;
