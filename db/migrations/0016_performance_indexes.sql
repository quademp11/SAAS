-- Part C3: performance indexes for reporting and ledger queries.

create index if not exists invoices_business_customer_issue_idx
  on invoices (business_id, customer_id, issue_date desc);

create index if not exists invoices_business_finalized_issue_idx
  on invoices (business_id, finalized_at, issue_date desc);

create index if not exists credit_notes_business_issue_idx
  on credit_notes (business_id, issue_date desc);

create index if not exists credit_notes_business_invoice_idx
  on credit_notes (business_id, invoice_id);

create index if not exists journal_entries_business_date_idx
  on journal_entries (business_id, entry_date desc);

create index if not exists journal_entries_business_source_idx
  on journal_entries (business_id, source_type, source_id);

create index if not exists journal_lines_business_entry_idx
  on journal_lines (business_id, entry_id);

create index if not exists expenses_business_category_date_idx
  on expenses (business_id, category_id, spent_on desc);

create index if not exists payment_allocations_business_payment_idx
  on payment_allocations (business_id, payment_id, invoice_id);