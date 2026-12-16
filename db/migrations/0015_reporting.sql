-- Part C2: reporting support.
--
-- 1. Cost of goods is taken from the product cost when an invoice is finalized
--    (only where the product has a cost). The cost is snapshotted on the line so
--    a later price change cannot rewrite history, and the sale entry debits
--    Cost of goods sold (5000) and credits Inventory (1200). A credit note with
--    a product line reverses its cost in the same entry.
-- 2. Every business gets the Inventory account, including older businesses that
--    were created before it was in the starter chart.
-- 3. Saved list views gain a "reports" screen so a report's period, comparison
--    and filters can be saved like any other list view.

insert into accounts (business_id, code, name, type, normal_side)
select b.id, '1200', 'Inventory', 'asset', 'debit'
  from businesses b
 where not exists (
   select 1 from accounts a where a.business_id = b.id and a.code = '1200'
 );

alter table invoice_lines
  add column if not exists cost_known boolean not null default false,
  add column if not exists cost_minor bigint not null default 0 check (cost_minor >= 0);

alter table credit_note_lines
  add column if not exists product_id uuid,
  add column if not exists cost_known boolean not null default false,
  add column if not exists cost_minor bigint not null default 0 check (cost_minor >= 0);

alter table saved_views drop constraint if exists saved_views_screen_check;
alter table saved_views add constraint saved_views_screen_check
  check (screen in ('customers', 'products', 'suppliers', 'reports'));
