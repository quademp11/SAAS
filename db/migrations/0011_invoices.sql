-- Phase 1c-i: invoices, payments, credit notes and the posting settings.
--
-- The 0008 tables were deliberately small placeholders for sample data. This
-- migration gives them the fields a real tax invoice needs, adds payments and
-- credit notes, and locks a finalized document: no edit, no delete, corrections
-- only by credit note.
--
-- Money stays in integer minor units. Statuses are NOT stored: they are derived
-- from facts (finalized_at, due_date, paid, credited, voided) in one pure
-- function, so nothing can hand-set "paid".

-- ------------------------------------------------------- posting accounts
-- One more starter account: money a customer has paid but not used yet.
insert into accounts (business_id, code, name, type, normal_side)
select b.id, '2200', 'Customer credits', 'liability', 'credit'
  from businesses b
 where not exists (
   select 1 from accounts a where a.business_id = b.id and a.code = '2200'
 );

alter table businesses
  add column if not exists receivable_account_id uuid,
  add column if not exists revenue_account_id uuid,
  add column if not exists tax_account_id uuid,
  add column if not exists advance_account_id uuid,
  add column if not exists invoice_terms text not null default '',
  add column if not exists invoice_footer text not null default '',
  add column if not exists invoice_template jsonb not null default '{}'::jsonb,
  add column if not exists tax_number text not null default '',
  add column if not exists address text not null default '';

update businesses b set
  receivable_account_id = coalesce(receivable_account_id,
    (select id from accounts where business_id = b.id and code = '1100')),
  revenue_account_id = coalesce(revenue_account_id,
    (select id from accounts where business_id = b.id and code = '4000')),
  tax_account_id = coalesce(tax_account_id,
    (select id from accounts where business_id = b.id and code = '2100')),
  advance_account_id = coalesce(advance_account_id,
    (select id from accounts where business_id = b.id and code = '2200'));

-- ------------------------------------------------------- payment methods
-- Every method maps to one account, so a payment knows where the money landed.
create table if not exists payment_methods (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 40),
  kind text not null check (kind in ('cash', 'bank', 'card', 'cheque', 'wallet', 'other')),
  account_id uuid not null,
  sort smallint not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, name),
  foreign key (business_id, account_id) references accounts (business_id, id)
);

-- Existing businesses get the UAE/GCC defaults, all posting to Cash until the
-- owner maps a bank account. New businesses are seeded in createBusiness.
insert into payment_methods (business_id, name, kind, account_id, sort)
select b.id, m.name, m.kind,
       (select id from accounts where business_id = b.id and code = '1000'), m.sort
  from businesses b
  cross join (values ('Cash', 'cash', 1), ('Card', 'card', 2),
                     ('Bank transfer', 'bank', 3), ('Cheque', 'cheque', 4),
                     ('Mobile wallet', 'wallet', 5)) as m(name, kind, sort)
 where not exists (select 1 from payment_methods p where p.business_id = b.id);

-- ------------------------------------------------------------- invoices
alter table invoices
  alter column number drop not null,
  add column if not exists series text not null default 'INV',
  add column if not exists due_date date,
  add column if not exists discount_minor bigint not null default 0 check (discount_minor >= 0),
  add column if not exists net_minor bigint not null default 0 check (net_minor >= 0),
  add column if not exists paid_minor bigint not null default 0 check (paid_minor >= 0),
  add column if not exists credited_minor bigint not null default 0 check (credited_minor >= 0),
  add column if not exists finalized_at timestamptz,
  add column if not exists finalized_by uuid references users (id),
  add column if not exists idempotency_key text,
  add column if not exists journal_entry_id uuid,
  add column if not exists customer_name text not null default '',
  add column if not exists customer_tax_number text not null default '',
  add column if not exists customer_address text not null default '',
  add column if not exists payment_terms_days smallint not null default 0
    check (payment_terms_days between 0 and 365),
  add column if not exists tax_inclusive boolean not null default false,
  add column if not exists public_token_hash text,
  add column if not exists public_token_created_at timestamptz,
  add column if not exists public_token_revoked_at timestamptz;

-- The 0008 status values cannot express the real lifecycle; the status is
-- derived from facts now, so the column is gone rather than left as a trap.
alter table invoices drop constraint if exists invoices_status_check;
alter table invoices drop column if exists status;

create unique index if not exists invoices_business_idempotency_idx
  on invoices (business_id, idempotency_key) where idempotency_key is not null;
create unique index if not exists invoices_public_token_idx
  on invoices (public_token_hash) where public_token_hash is not null;
create index if not exists invoices_business_issue_idx
  on invoices (business_id, issue_date desc);

alter table invoice_lines
  alter column quantity type numeric(14,3) using quantity::numeric(14,3),
  add column if not exists product_name text not null default '',
  add column if not exists sku text not null default '',
  add column if not exists unit text not null default '',
  add column if not exists discount_minor bigint not null default 0 check (discount_minor >= 0),
  add column if not exists net_minor bigint not null default 0 check (net_minor >= 0),
  add column if not exists tax_minor bigint not null default 0 check (tax_minor >= 0),
  add column if not exists tax_name text not null default '',
  add column if not exists tax_inclusive boolean not null default false,
  add column if not exists position smallint not null default 0;

-- ----------------------------------------------------- finalized documents
-- A finalized invoice is a tax document. The database refuses every change to
-- what it says, and refuses DELETE, whatever the application code does. The
-- running totals (paid, credited) and the public link may still change.
create or replace function invoices_guard_finalized() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    -- Sample rows are removed in one step from the onboarding screen; they are
    -- marked, and no real business record depends on them.
    if old.finalized_at is not null and not old.is_sample then
      raise exception 'a finalized invoice cannot be deleted; correct it with a credit note';
    end if;
    return old;
  end if;

  if old.finalized_at is not null and not old.is_sample and new.finalized_at is not null then
    if new.number is distinct from old.number
       or new.series is distinct from old.series
       or new.issue_date is distinct from old.issue_date
       or new.due_date is distinct from old.due_date
       or new.customer_id is distinct from old.customer_id
       or new.customer_name is distinct from old.customer_name
       or new.customer_tax_number is distinct from old.customer_tax_number
       or new.customer_address is distinct from old.customer_address
       or new.subtotal_minor is distinct from old.subtotal_minor
       or new.discount_minor is distinct from old.discount_minor
       or new.net_minor is distinct from old.net_minor
       or new.tax_minor is distinct from old.tax_minor
       or new.total_minor is distinct from old.total_minor
       or new.currency is distinct from old.currency
       or new.notes is distinct from old.notes
       or new.tax_inclusive is distinct from old.tax_inclusive
       or new.payment_terms_days is distinct from old.payment_terms_days
    then
      raise exception 'a finalized invoice cannot be edited';
    end if;
  elsif old.finalized_at is not null and new.finalized_at is null then
    raise exception 'a finalized invoice cannot go back to draft';
  end if;

  return new;
end
$$;

drop trigger if exists invoices_guard on invoices;
create trigger invoices_guard
  before update or delete on invoices
  for each row execute function invoices_guard_finalized();

create or replace function invoice_lines_guard_finalized() returns trigger
language plpgsql as $$
declare
  invoice_finalized timestamptz;
  invoice_is_sample boolean;
begin
  if tg_op = 'DELETE' then
    select finalized_at, is_sample into invoice_finalized, invoice_is_sample from invoices
     where business_id = old.business_id and id = old.invoice_id;
  else
    select finalized_at, is_sample into invoice_finalized, invoice_is_sample from invoices
     where business_id = new.business_id and id = new.invoice_id;
  end if;

  if invoice_finalized is not null and not coalesce(invoice_is_sample, false) then
    raise exception 'the lines of a finalized invoice cannot change';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

drop trigger if exists invoice_lines_guard on invoice_lines;
create trigger invoice_lines_guard
  before insert or update or delete on invoice_lines
  for each row execute function invoice_lines_guard_finalized();

-- ------------------------------------------------------------- payments
create table if not exists payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  customer_id uuid,
  method_id uuid not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null,
  paid_on date not null default current_date,
  reference text not null default '',
  notes text not null default '',
  idempotency_key text,
  reverses_payment_id uuid,
  journal_entry_id uuid,
  created_by_user_id uuid not null,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  foreign key (business_id, customer_id) references customers (business_id, id),
  foreign key (business_id, method_id) references payment_methods (business_id, id),
  foreign key (business_id, reverses_payment_id) references payments (business_id, id)
);
create unique index if not exists payments_business_idempotency_idx
  on payments (business_id, idempotency_key) where idempotency_key is not null;
create unique index if not exists payments_reversal_idx
  on payments (business_id, reverses_payment_id) where reverses_payment_id is not null;
create index if not exists payments_business_paid_idx
  on payments (business_id, paid_on desc);

-- Append-only: an allocation either applies money to an invoice or (as part of
-- a reversal) takes it back. A row is never edited or deleted.
create table if not exists payment_allocations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  payment_id uuid not null,
  invoice_id uuid not null,
  amount_minor bigint not null check (amount_minor > 0),
  direction text not null default 'apply' check (direction in ('apply', 'reverse')),
  created_at timestamptz not null default now(),
  unique (business_id, id),
  foreign key (business_id, payment_id) references payments (business_id, id),
  foreign key (business_id, invoice_id) references invoices (business_id, id)
);
create index if not exists payment_allocations_invoice_idx
  on payment_allocations (business_id, invoice_id);
create index if not exists payment_allocations_payment_idx
  on payment_allocations (business_id, payment_id);

-- ----------------------------------------------------------- credit notes
-- Created final: a credit note always has its own number and cannot be edited.
create table if not exists credit_notes (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses (id) on delete cascade,
  number text not null,
  series text not null default 'CN',
  invoice_id uuid not null,
  customer_id uuid,
  issue_date date not null default current_date,
  reason text not null check (length(btrim(reason)) between 1 and 200),
  subtotal_minor bigint not null default 0 check (subtotal_minor >= 0),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  net_minor bigint not null default 0 check (net_minor >= 0),
  tax_minor bigint not null default 0 check (tax_minor >= 0),
  total_minor bigint not null check (total_minor > 0),
  currency char(3) not null,
  voids_invoice boolean not null default false,
  applied_to_invoice_minor bigint not null default 0 check (applied_to_invoice_minor >= 0),
  to_customer_credit_minor bigint not null default 0 check (to_customer_credit_minor >= 0),
  idempotency_key text,
  journal_entry_id uuid,
  created_by_user_id uuid not null,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, number),
  foreign key (business_id, invoice_id) references invoices (business_id, id),
  foreign key (business_id, customer_id) references customers (business_id, id)
);
create unique index if not exists credit_notes_business_idempotency_idx
  on credit_notes (business_id, idempotency_key) where idempotency_key is not null;

create table if not exists credit_note_lines (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  credit_note_id uuid not null,
  description text not null default '',
  product_name text not null default '',
  sku text not null default '',
  quantity numeric(14,3) not null default 1 check (quantity > 0),
  unit_price_minor bigint not null default 0 check (unit_price_minor >= 0),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  net_minor bigint not null default 0 check (net_minor >= 0),
  tax_rate_bp integer not null default 0 check (tax_rate_bp between 0 and 10000),
  tax_name text not null default '',
  tax_minor bigint not null default 0 check (tax_minor >= 0),
  line_total_minor bigint not null default 0 check (line_total_minor >= 0),
  position smallint not null default 0,
  foreign key (business_id, credit_note_id) references credit_notes (business_id, id) on delete cascade
);

-- ------------------------------------------------------------- row security
alter table payment_methods enable row level security;
alter table payment_methods force row level security;
alter table payments enable row level security;
alter table payments force row level security;
alter table payment_allocations enable row level security;
alter table payment_allocations force row level security;
alter table credit_notes enable row level security;
alter table credit_notes force row level security;
alter table credit_note_lines enable row level security;
alter table credit_note_lines force row level security;

drop policy if exists payment_methods_tenant on payment_methods;
create policy payment_methods_tenant on payment_methods for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists payments_tenant on payments;
create policy payments_tenant on payments for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists payment_allocations_tenant on payment_allocations;
create policy payment_allocations_tenant on payment_allocations for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists credit_notes_tenant on credit_notes;
create policy credit_notes_tenant on credit_notes for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

drop policy if exists credit_note_lines_tenant on credit_note_lines;
create policy credit_note_lines_tenant on credit_note_lines for all to app_user
  using (business_id = nullif(current_setting('app.business_id', true), '')::uuid)
  with check (business_id = nullif(current_setting('app.business_id', true), '')::uuid);

grant select, insert, update, delete on payment_methods to app_user;
grant select, insert, update on payments to app_user;
grant select, insert on payment_allocations to app_user;
grant select, insert on credit_notes to app_user;
grant select, insert on credit_note_lines to app_user;

-- Allocations, credit notes and their lines have no edit and no delete path.
revoke update, delete on payment_allocations from app_user;
revoke update, delete on credit_notes from app_user;
revoke update, delete on credit_note_lines from app_user;
-- The journal entry is posted after the row exists, so one column stays
-- writable; nothing else on a credit note can change.
grant update (journal_entry_id) on credit_notes to app_user;
revoke delete on payments from app_user;

-- --------------------------------------------------- public invoice link
-- A customer opens /i/<token>. The app has no session, so the only thing it can
-- present is the token; the policies below allow READ ONLY of the one invoice
-- whose stored hash matches, its lines, and its business header. Nothing else
-- in the tenant becomes visible.
alter table businesses
  add column if not exists credit_note_number_format text not null default 'CN-{YYYY}-{SEQ:5}';

drop policy if exists invoices_public_link on invoices;
create policy invoices_public_link on invoices for select to app_user
  using (
    public_token_hash is not null
    and public_token_revoked_at is null
    and public_token_hash = nullif(current_setting('app.public_token_hash', true), '')
  );

drop policy if exists invoice_lines_public_link on invoice_lines;
create policy invoice_lines_public_link on invoice_lines for select to app_user
  using (
    nullif(current_setting('app.public_token_hash', true), '') is not null
    and exists (
      select 1 from invoices i
       where i.business_id = invoice_lines.business_id
         and i.id = invoice_lines.invoice_id
         and i.public_token_hash = current_setting('app.public_token_hash', true)
         and i.public_token_revoked_at is null
    )
  );

drop policy if exists businesses_public_link on businesses;
create policy businesses_public_link on businesses for select to app_user
  using (
    exists (
      select 1 from invoices i
       where i.business_id = businesses.id
         and i.public_token_hash = nullif(current_setting('app.public_token_hash', true), '')
         and i.public_token_revoked_at is null
    )
  );
