# Progress

## Part C2: remaining reports and dashboard — 16 December 2026

**Status:** all 9 Part C2 checklist items are done and ticked in
`docs/part-c-checklist.md`. Part C3 was not started.

### What is built

- **Profit and loss** (accrual): revenue from finalized invoices minus credit
  notes; cost of goods sold only where a product cost exists (migration
  `0015_reporting.sql` adds Inventory `1200` and cost snapshots on invoice and
  credit-note lines, reversed in the same journal entry); expenses by category
  plus a row for any ledger account without an expense category, so total
  expenses equal the journal. When any line lacks cost, the report says
  "cost of goods missing for N items" and shows no margin percentage.
- **Other reports**: expense summary by category (with a tax-treatment filter
  and reversals), tax summary (output tax, recoverable input tax, other
  movements, net, tax-account balance and non-recoverable tax as an expense),
  account balances from the journal, and overdue invoices.
- **Dashboard** (`/dashboard`): sales today, sales this month, receivables,
  cash and bank, expenses this month and overdue invoices, all built from the
  same report functions as the report screens; a new-business empty state;
  sales/viewer roles see sales, receivables and overdue only; a job warning
  comes from active `expense_templates` with failures or a due run date.
- **Report screens and routes**: `/reports/[reportId]` with period presets,
  custom dates, previous-period comparison, report filters, totals, drill-down
  to invoices/credit notes (sales) or open documents (ageing), saved filters
  through the `views` screen `reports`, and Excel/PDF buttons. API routes cover
  the list, screen result, export, drill-down and dashboard. Exports require
  `export.data`, use the same runner result as the screen, and write a
  `report.export` audit row.
- **Permissions, isolation and copy**: every new route has an
  `ENDPOINT_POLICIES` entry and a policy-table test; sales/viewer restrictions
  and second-business denial are tested on every report, export, drill-down
  and dashboard route; report/dashboard copy uses translation keys in
  `src/lib/i18n.ts` and the brand guard passes.
- **Reconciliation tests that fail the build** (`reconciliation-c2.ts`): P&L
  equals the journal, tax summary equals tax accounts, account balances equal
  journal balances, trial balance sums to zero, dashboard numbers equal the
  reports, and route-level tests read every Excel/PDF export back against the
  screen.

### Verified

| Check | Result |
| --- | --- |
| `bun run typecheck` | pass |
| `bun run test:brand` | pass |
| `bun run build` | pass (production env gate values, clean `.next`) |
| `bun test tests/reports-routes.test.ts tests/reports-i18n.test.ts` (PGlite) | 7 pass |
| `bun run test:pg` focused report files (real PostgreSQL, 8 files) | 21 pass |
| `bun run test:pg tests/permissions.test.ts tests/report-export.test.ts tests/reports-framework.test.ts` (real PostgreSQL) | 22 pass |
| `bun run test:reports-e2e` (production server, America/New_York mixed month) | pass: 7 reports reconciled, 14 exports read back equal the screen, dashboard matched, second business refused and saw nothing |
| `bun run test:reports` (signed-in browser review) | pass: 50 screenshots (dashboard + 7 reports at 390/820/1440 light/dark, plus 2 drill-downs), 0 axe findings, keyboard clean, empty dashboard state checked; exports saved in `docs/statements/reports/` |

### Screenshot review (all 50 opened and checked)

- **Dashboard** at 390/820/1440, light and dark: figures, job warning, setup
  panel and quick links read cleanly; the job warning was squeezed into a
  narrow column on phones and was fixed to stack below `sm`.
- **Sales summary and receivables ageing**: cards below 1024 px and full tables
  at 1440; drill-down panels at 1440 light/dark show the documents and signed
  total. A credit note is now shown with a minus sign (`-105.00`).
- **Profit and loss**: shows the missing-cost detail in the rows, notes and
  details, with no margin percentage; ledger-only Bad debts appears as its own
  row.
- **Expense summary, tax summary, account balances, overdue invoices**: totals,
  filters, notes and cards/tables are readable in both themes. Empty "Total"
  rows on P&L, tax summary and account balances were removed.
- **Fixes from the review**: the 820 px table clipping was replaced by cards
  below `lg`; dashboard metric links lost their mismatched `aria-label` (axe
  failure) in favour of a visually hidden "Open …" phrase; focus rings were
  cleared before screenshots; the generated timestamp is now formatted in the
  business time zone, not the device time zone.

### Not verified

- **PDFs were read back as text and compared with the screen; they were not
  opened in a viewer by eye.** There is no C3 render check for clipped text,
  page numbers or brand header/footer yet; the existing exporter can still
  truncate long cell text with an ellipsis.
- **Part C3 is not started**: no job-status endpoint or scheduler runbook,
  performance tests, streamed exports, or other C3 items. The dashboard job
  warning reads only the existing `expense_templates` fields.
- **The full test suite was not run locally on this pass** (focused report,
  permission, export and framework tests passed on PGlite and real
  PostgreSQL); CI runs the full suite after the push.
- **The local review/E2E run used a throwaway PostgreSQL cluster in the system
  temp folder** because the project `.devdb` cluster was not running after the
  runner interruption; the project database was left untouched.
- **CI for this push is checked once after pushing** and recorded in the final
  report if it answers.

## Part C1: reporting foundations — 16 December 2026

**Status:** all 28 Part C1 checklist items are done and ticked in
`docs/part-c-checklist.md`. The work was committed one checklist item at a time.
Part C2 and Part C3 were not started.

### What is built

- **Report period module** (`src/domain/report-period.ts`,
  `src/server/report-business.ts`): business time zone, fiscal year start
  month, presets (today, yesterday, this week Monday to Sunday, this month,
  last month, this quarter, fiscal year to date, custom), and a previous
  period of equal length that ends the day before. Dates are calendar strings;
  day arithmetic does not depend on daylight-saving shifts.
- **Report framework** (`src/server/reports/definition.ts`,
  `src/server/reports/runner.ts`, `src/server/report-export.ts`): one typed
  definition per report (filters, columns, totals, permission), one runner,
  one Excel exporter, one PDF exporter, and one `exportReport` entry that
  checks `export.data` and writes both files from the same runner result. PDFs
  with more than six columns switch to landscape.
- **Reports**: sales summary (daily finalized invoices and credit notes, with
  invoice and credit-note columns kept apart and "Net after credits" equal to
  invoices minus credit notes); receivables ageing as of the period end (open
  invoices, opening balances, write-offs and reversals, and walk-in invoices
  under "(No customer)"); documents dated after the as-of date are left out.
- **Reconciliations** (`src/server/reports/reconciliation.ts`): sales report
  equals invoices minus credit notes; ageing total equals receivable account
  1100 as of the period end; Excel and PDF exports equal the runner result for
  both reports.

### Verified

| Check | Result |
| --- | --- |
| `bun run typecheck` | pass after every checklist item |
| `bun run test` (PGlite) | 253 pass, 2 skip (real-Postgres only), 0 fail across 26 files, 91.34 s |
| `bun test tests/report-period.test.ts` | 26 pass |
| `bun test tests/report-currency.test.ts` | 3 pass (JPY, AED, KWD) |
| `bun test tests/reports-framework.test.ts` | 6 pass |
| `bun test tests/report-export.test.ts` | 5 pass |
| `bun test tests/reports.test.ts` | 3 pass |
| `bun test tests/report-reconciliation.test.ts` | 3 pass |

### Not verified

- **No report screen or API route was built in C1.** "Export equals screen"
  compares the files with the runner result that a screen renders, not with a
  rendered page. There is no route in `ENDPOINT_POLICIES` for reports yet.
- **PGlite only.** The suite did not run on real PostgreSQL here; the two
  real-Postgres concurrency tests are skipped.
- **PDFs were checked by reading their text back, not opened in a viewer.**
  Wide PDFs use landscape; there are no page numbers, brand header or footer
  yet (Part C3).
- **No production build, browser check or screenshot review was run for C1.**
- **CI for this push is checked once after pushing** and recorded below if it
  answers.
- **Part C2 and Part C3 are not started.**

## Expenses and money accounts — 14 December 2026

**Status:** Part A's small items are done, and Part B is built and proven by
14 tests plus a signed-in browser review. Everything is committed. The CI run
for this commit is checked once at the end of this section; no reports or
billing work was started.

### A. Small items

- **Ledger against receivable.** `docs/chart-of-accounts-review.md` explains
  every default account. The scenario test now asserts the formula itself:
  customer net balance = receivable (1100) − customer credits (2200), so
  3,445.00 − 250.00 = 3,195.00 is checked, not remembered. The statement nets
  one customer's advance into their balance, so its own `customerCreditMinor`
  stays zero; the 2200 account holds the advance.
- **CI logs.** `gh` is still not installed on this machine. The GitHub job-log
  endpoint answers 403 without admin rights, so the log text cannot be read
  here. The catalogue step is asserted locally instead (see below).
- **The mobile account link** now shows a person icon and one fixed label,
  "Account menu", instead of initials that arrive later. Its accessible name is
  the same before and after the business loads. `scripts/catalog-e2e.mjs` checks
  the label in both states, and the full catalogue run passes.
- **Chart review for the accountant:** `docs/chart-of-accounts-review.md`, with
  the six open questions (recoverable input tax, discounts, rounding, customer
  deposits, owner drawings, inventory) left for the accountant to answer. The
  chart was not otherwise changed.

### B. Expenses and accounts

What is built:

- **Expenses** with date, category (inline create), gross amount, tax rate,
  recoverable flag, payee, payment account, reference and notes. Money is
  integer minor units through the one money module. Tax is derived from the
  gross with `taxInclusive`, never a float.
- **Posting.** Recoverable tax debits 2100; non-recoverable tax stays inside the
  category's expense account. Every posted expense has one balanced entry.
- **Append-only.** A posted expense cannot be edited or deleted (database
  trigger); a correction is a linked reversal row with the opposite entry.
  Above the business's approval limit an expense waits as `pending`, posts only
  when an approver accepts it, and stores who approved it and when.
- **Attachments.** PDF, PNG, JPEG and WebP up to 5 MB, accepted by content
  sniffing of the first bytes, not the file name. Names are sanitised; the disk
  key is a random UUID; files live outside the web root in `.data/` and are read
  only through a route that checks the tenant and `business.read`.
- **Recurring templates** (daily, weekly, monthly, yearly) run through
  `POST /api/businesses/:id/expenses/recurring/run`, protected by the cron
  secret header. One expense per (template, period) is enforced by a unique
  index; a retry is skipped. A failure leaves the due date in place and shows
  `last_error` and `failure_count`.
- **Accounts.** Cash (1000), Bank (1010) and Wallet (1020) with journal-derived
  balances, one opening balance each, transfers between them, and a statement
  with a running balance. Customer payments and expenses post to these accounts.
- **Files.** Expense list and account statement as PDF and Excel, behind
  `export.data`. Both read the same service as the screen.

Test results on PGlite (`bun test`): **205 pass, 2 skip (real-Postgres only),
0 fail** across 20 files. On a throwaway real PostgreSQL 17 cluster the four
expense tests also pass (`bun scripts/test-postgres.mjs tests/expenses.test.ts`).
A full `bun run test:pg` run stopped at `settings.test.ts` because one test hit
its 30 s timeout while this machine was also running the browser review; that
file passed alone on the same cluster (19 of 19). The new `tests/expenses.test.ts` covers an opening
balance, a recoverable-tax expense with an attachment, a transfer, a recurring
run twice, a reversal, an approval above a limit, a failed recurring run that
keeps its date and succeeds on retry, tenant isolation for an attachment, a
statement and an expense list, both exports read back, and both
reconciliations. The reconciliation
fails the build when an expense account, the recoverable tax, a transfer, an
opening balance or the trial balance disagrees.

### Screenshots, reviewed by me

24 new screens at 390, 820 and 1440 px in light and dark: `expenses-*` and
`accounts-*`, plus the new-expense and transfer dialogs at all three widths in
both themes. I opened every one of them. The phone list first showed a cut-off
table; it is now one card per expense with date, category, payee, amount, status
and actions. The new-expense dialog on a phone also cut off its Save button, so
its actions now sit in a fixed footer while the form scrolls. New businesses
map the mobile-wallet payment method to the 1020 Wallet account. The review also found a real date bug: node-postgres returns a
`date` as local midnight, and `toISOString()` showed the day before for dates
written by the cron. Dates are now read from the local parts.

### Files to open by hand

- `docs/statements/expenses-list.pdf` and `expenses-list.xlsx`
- `docs/statements/account-statement-Cash.pdf` and `account-statement-Cash.xlsx`
- `docs/chart-of-accounts-review.md` for the accountant

### Not verified

- The CI run for this commit has not finished at the time of writing; it is
  checked once after the push.
- The complete real-Postgres run was not green as one run: it stopped on a
  timed-out settings test under load. The expense file and the settings file
  each pass on their own on that cluster; the remaining files after `settings`
  were not run locally.
- No scheduler is wired in this repository to call the recurring route. The
  route and its idempotency are tested; the deployment still needs a cron entry
  with `EXPENSE_CRON_SECRET` (falls back to `EMAIL_CRON_SECRET`).
- Attachments are stored on local disk only. There is no object-storage
  implementation yet, no antivirus scan and no image preview.
- Approval sends no notification; the pending row is visible in the list.
- The exported PDF uses a simple built-in font and no page numbers.
- Reports (Part C) and billing are not started.

## Red catalogue step, and the customer statement proven — 13 December 2026

**Status:** the catalogue step that was red on run 50 and run 51 now passes ten
runs in a row against a production build. Part A of the customer ledger is
proven by tests and by a signed-in browser review, and the screenshots were
regenerated with the deleted pages removed. The work is committed and pushed;
the CI result for this commit is reported below when it finishes.

### The red CI step

Runs 50 and 51 both failed only at **"Catalogue click-through"** (step 21 of
the `verify` job; read through the GitHub REST API). This machine still has no
`gh` (checked on PATH, Program Files, winget, Chocolatey and PowerShell), and
the job log endpoint answers 403 without admin rights, so the log line itself
was not available.

The step fails at the end: it audits the four catalogue screens with axe and a
keyboard pass while signed in. Reproduced locally on a production build against
a fresh migrated PostgreSQL 17 database (`saas_catalog`, as `app_user`):

| Run | Result |
| --- | --- |
| Before the fix, `bun run test:catalog` | **failed**, `label-content-name-mismatch` on `a[aria-label="Account menu"]` at 390 and 820 px in both themes |
| After the fix, ten runs in a row | **10 of 10 passed**, 7 of 7 steps each |
| After the fix, one more run on the final build | passed |

The cause was not a race. The mobile header link shows the user's initials, but
its `aria-label` said only "Account menu", so the visible text was missing from
the accessible name. That day it was changed to `Account menu: <initials>`.
Later the initials were replaced by a person icon with the fixed label
"Account menu", because the initials arrive asynchronously.

### Part A: the customer ledger

**a. The 6400 Bad debts account reaches older businesses.** Migration 0013
inserts it for every business and links `businesses.bad_debt_account_id`.
`tests/migration-backfill.test.ts` takes a business back to its pre-0013 shape
(12 accounts, no link), applies only that part of the migration, and checks the
account and the link, then runs it again and finds no duplicate.

The full default chart, for an accountant to review:

| Code | Name | Type | Normal side |
| --- | --- | --- | --- |
| 1000 | Cash | asset | debit |
| 1010 | Bank | asset | debit |
| 1020 | Wallet | asset | debit |
| 1100 | Accounts receivable | asset | debit |
| 1200 | Inventory | asset | debit |
| 2000 | Accounts payable | liability | credit |
| 2100 | Tax payable | liability | credit |
| 2200 | Customer credits | liability | credit |
| 3000 | Opening balance equity | equity | credit |
| 4000 | Sales revenue | revenue | credit |
| 5000 | Cost of goods sold | expense | debit |
| 6000 | Operating expenses | expense | debit |
| 6400 | Bad debts | expense | debit |

**b. The whole story is one test.** `tests/customer-ledger-scenario.test.ts`
posts an opening balance (1,000.00), invoice A (1,050.00), a part payment
(400.00), an advance (250.00), invoice B (2,100.00), a credit note (105.00), a
write-off of 300.00 and its reversal, and a write-off of 200.00 that stands. It
then checks:

- ledger debits 4,450.00 and credits 1,255.00, balance 3,195.00;
- trial balance 0, every journal entry balances, no unbalanced ledger document;
- receivable 3,445.00 = open invoices 2,645.00 + openings 1,000.00 − write-offs 200.00;
- ageing total 3,445.00 = the receivable, and 3,195.00 + the 250.00 on account = 3,445.00;
- customer credits 250.00 = expected 250.00;
- credit limit: block refuses, an owner override is audited and allowed, a
  salesperson with the flag is still refused, warn finalizes, off ignores the limit;
- the PDF starts with `%PDF-` and the workbook with `PK`.

**c. Signed-in axe and keyboard.** `scripts/ledger-review.mjs` (`bun run
test:ledger`) signs in and audits the statement at 390, 820 and 1440 px in both
themes, plus the write-off and opening-balance sheets while open. Result: **no
axe findings and no keyboard flags**; a tab never left an open sheet. It is now
a CI step, "Customer statement review", before the auth journey.

**d. Screenshots.** 66 images regenerated: 54 page screenshots (9 screens × 3
widths × 2 themes), 8 sheet screenshots, 2 Saudi invoice notices and 2 Saudi
onboarding notices. 24 images of the deleted pages (`/design`, `/inventory`,
`/reports`, admin plans) were removed. Review found and fixed four problems:

1. The movement table called its debit and credit columns "Paid" and "Receive
   payment". They now read **Charge** and **Credit**.
2. A date input lost its focus ring while a day, month or year segment had
   focus; `.input:focus-within` now keeps it.
3. Opening the wizard and changing the country showed "Business name must be
   1–120 characters" before anything was typed. Autosave now waits for a name.
4. A quantity of 2 showed as `2.000` on the invoice screen and the public
   invoice. It shows `2` now.

**e. Files to open by hand:**

- `docs/statements/customer-statement-Amina-Traders.pdf` — one page; A4 layout, totals and the running statement.
- `docs/statements/customer-statement-Amina-Traders.xlsx` — two sheets, `Statement` and `Ageing`; the ageing values were read back and match the screen.

### Verified

| Check | Result |
| --- | --- |
| `bun run typecheck` | pass |
| `bun test tests/customer-ledger-scenario.test.ts tests/migration-backfill.test.ts` | 4 pass, 0 fail |
| `bun run build` with the CI brand values | pass, including the mock guard |
| `bun run test:catalog` ten times | 10 pass, 0 fail |
| `bun run test:ledger` | pass, axe 0 findings, keyboard 0 flags |
| `bun run screenshots` | 54 screenshots |

### Not verified

- **The CI failure line of runs 50 and 51 was not read.** The step name is
  known; the message inside it is not. The reproduced failure is in the same
  step and is fixed, but the two are not proven to be the same line.
- **The statement PDF was not opened in a viewer.** Its page count (1), header
  and size (2,199 bytes) were checked; the workbook cells were read back.
- **The screenshots are Chromium at emulated widths**, not a real phone or
  Safari.
- **CI has not run these commits yet** when this was written.

## Three fixes: click-through, Bun pin, sample pages — 13 December 2026

**Status:** the three fixes are committed. The click-through now creates its
own account, the Bun version is pinned in the CI workflow only, and the
Phase 0 sample pages are gone with a build guard against their ids.

### Bun versions

| Where | Version |
| --- | --- |
| This machine (the Bun that Freebuff Desktop ships) | 1.4.5 |
| CI (`bun-version` in `.github/workflows/ci.yml`) | 1.4.5 |

No machine outside CI was changed. `.bun-version` was removed so the pin
lives in the workflow alone. A crash signature (a panic or exit code 3) is
retried once per test file, every retry is counted and printed in the CI
summary, and a normal test failure is never retried.

### What changed, one commit each

1. `703f09e` **the click-through creates its own account.** `scripts/e2e.mjs`
   signs up through the API, runs the email cron, reads the verification link
   from the file outbox, signs in and completes onboarding, then issues a real
   invoice, payment and opening balance. `scripts/harness.mjs` holds that
   journey for the click-through, the axe audit, the keyboard pass and the
   screenshots, so all of them run signed in. The workflow gives those steps
   `EMAIL_OUTBOX_DIR` and `EMAIL_CRON_SECRET`, the same values the server uses.
2. `80694d8` **the Bun pin is in the workflow only** (see above).
3. `90d3316` **the sample pages are gone.** `/design`, `/inventory` and
   `/reports` were deleted, `src/lib/data.ts` with them, and the dashboard and
   shell read the signed-in business with an empty state instead of sample
   figures. `scripts/mock-guard.mjs` runs in `bun run build` and fails it on a
   sample customer id (`c-10xx`), a sample invoice number (`INV-2026-0xxx`), an
   import of the deleted mock module, or the sample business name.

The customer statement work from the interrupted session was committed as
`630f7a3`; it is the ledger read, openings, write-offs, ageing, credit limit,
PDF and Excel exports and reminder drafts described below. Nothing new was
started on it this session.

### Verified this session

| Check | Result |
| --- | --- |
| `bun run typecheck` | pass |
| `bun test tests/customer-ledger.test.ts tests/customer-ledger-actions.test.ts tests/permissions.test.ts` | 23 pass, 0 fail |
| `bun scripts/mock-guard.mjs` | pass: no sample ids or mock imports in `src/` |
| `bun run build` with the CI brand values | pass; the mock guard and the brand guard ran as part of it |
| CI run 49 on `1ed36f5` | typecheck, PGlite, real Postgres, migrations, role guard, dev smoke, build, server start, **click-through**, **accessibility audit**, **keyboard pass**, wizard, catalogue and auth journeys passed |
| CI run 49, "Upload catalogue screenshots" | failed: an artifact upload, not a check. Both upload steps now carry `continue-on-error: true`, so a storage or upload problem cannot fail a green run |
| CI run 50 on `e4328f7` | typecheck, PGlite, real Postgres, migrations, role guard, dev smoke, build, server start, click-through, axe, keyboard and wizard passed; **"Catalogue click-through" failed** and the auth journey was skipped after it |

### Not verified this session

- **The click-through, axe audit, keyboard pass and screenshots were not run
  here.** They need a production server on a real PostgreSQL database, and
  the local database was not running this session. CI is the first real run of
  `scripts/e2e.mjs` against its own fresh account.
- **The full `bun test` suite was not run**; only the three files that cover
  the committed ledger work were run.
- **"Catalogue click-through" is red on run 50** and was green on run 49 with the same app code, so it looks flaky rather than broken; its log needs a repository admin token, which this machine does not have (no `gh`). It is the one red step on `main`.
- **No screenshots were reviewed.** `docs/screenshots/` still holds the Phase 0
  images, which show pages that no longer exist.
- **`gh` is not installed on this machine**, so the CI result was read from the
  GitHub REST API instead of `gh run view`.

## Phase 1c-i: invoices, payments and credit notes — 11 December 2026

**Status:** the sales core works end to end: draft → finalize with a gapless
number and a balanced journal entry → payment (part, full, advance) → credit
note → PDF and public link. The click-through in `scripts/sales-e2e.mjs` passes
against a real server and PostgreSQL, and the screenshots in
`docs/sales-screens/` were reviewed at 390, 820 and 1440 px in both themes.

### What exists

- **Schema** (`db/migrations/0011_invoices.sql`): payment methods per business,
invoice and line snapshots, payments, allocations, credit notes, RLS on every
new table, and database triggers that refuse an edit or delete of a finalized
invoice and of its lines. Status is derived, never stored.
- **Money** (`src/domain/invoice.ts`): tax-inclusive and tax-exclusive prices,
several rates, 0/2/3-decimal currencies, line and document discounts allocated
by largest remainder, and one invariant — `net + tax = total` to the minor unit.
- **Services**: `invoices.ts` (draft, edit, finalize, public link, email),
`payments.ts` (allocation, overpayment refused under a row lock, reversal),
`credit-notes.ts` (own sequence, cap, the part above the balance becomes a
customer credit), `reconciliation.ts` (four checks that throw).
- **API**: 20 routes, each with an entry in `ENDPOINT_POLICIES`; the permission
matrix test covers them. New permissions: `invoices.write`, `payments.write`,
`credit_notes.write`, `invoices.share`.
- **PDF** (`src/domain/pdf.ts`): A4 tax invoice and 80 mm receipt, plus credit
notes; accent colour, footer and logo mark from the business settings. A Saudi
document says plainly that it is not a ZATCA e-invoice: no QR is drawn until a
real, stamped e-invoice exists.
- **Screens**: `/sales`, `/sales/new` (search or scan, quick-add customer,
payment sheet), `/sales/[id]` (finalize, pay, credit note, share, email, PDF,
receipt), `/settings/invoices` (number formats, terms, footer, colour, posting
accounts), and the signed-out `/i/[token]` page.

### Verified

| Check | Result |
| --- | --- |
| `bun run typecheck` | pass |
| `bun test` | 186 tests, 184 pass, 2 skip, 0 fail (about 156 s) |
| `bun run test:pg` | 15/15 files pass on real PostgreSQL 17, one process each |
| `bun run test:pg tests/invoices.test.ts` | 26 pass, three runs in a row |
| `bun run build` | pass, including the edge bundle of the instrumentation hook |
| `bun run test:dev` | pass: `/login` 200, `/api/auth/session` 401 |
| `bun run test:sales` | 8/8 steps, 42 s, production build on a fresh migrated database |

CI run 42 failed on real PostgreSQL: the two-tab test let both payments
through. The balance was read in the same locking statement, with the view from
before the wait. `lockInvoices` now locks the rows first and reads the
allocated sums in a second statement, so the second tab sees the first tab's
money.

CI run 43 passed typecheck, PGlite, real PostgreSQL and the build, then stopped
at the click-through step: `scripts/e2e.mjs` signs nobody in and needs the sample
data in a database, which a fresh CI database has not got. That step is still
red and is a separate piece of work.

The real-Postgres suite now starts one `bun test` process per file. One process
running every file used to hang or crash part way through, and the file that died
was invisible. The runner stops on any non-zero exit, treats a signal, a crash
code or a ten-minute timeout as a failure, and kills the file in flight when the
runner is signalled. While fixing this, one email test process segfaulted inside
Bun itself (exit 3, "Bun has crashed"); the same file passed alone three times
in a row, and the next full run passed 15/15. That is a Bun runtime fault, not a
test failure, and the runner now reports it as a crash instead of hiding it.

The startup settings check (brand, encryption key, email provider) moved to
`src/instrumentation.node.ts`, loaded only when `NEXT_RUNTIME` is `nodejs`.
Putting it on the first database use made `pg` reach the edge bundle and broke
`next dev`; leaving it unawaited could not refuse a start. The documented
runtime split does both jobs, and `bun run build` proves the edge bundle.

### Not verified, or not built

- **The CI click-through gate is still red.** `scripts/e2e.mjs` needs a seeded
  database and a sign-in; a fresh CI database has neither. The new steps around
  it (dev smoke, sales click-through) do pass locally.
- **One Bun crash was seen** in a real-Postgres test process; it did not repeat.
  The suite is green, but the runtime fault is Bun's, not the app's.
- **Email is queued, not delivered.** The invoice email goes to the outbox; no
  real provider exists yet.
- **No ZATCA e-invoice.** A Saudi document says so, and no QR is drawn; the
  product does not claim compliance (see `docs/saas-plan.md` §7.7).
- **No customer ledger, expenses or reports yet** — that is 1c-ii.
- The screenshots show the fixed mobile bar over page content in a full-page
  capture; that is the capture, not the layout.

## Phase 1c-ii started: the customer statement — 12 December 2026

**Status:** the ledger read and its endpoint exist and are tested; the screen
still shows sample data. A5 is done: onboarding shows the Saudi e-invoicing
limit when the country is Saudi Arabia, and an invoice for a Saudi business
repeats it beside the share actions.

### Verified

| Check | Result |
| --- | --- |
| `bun run typecheck` | pass |
| `bun run test:pg tests/customer-ledger.test.ts` | 5 pass on real PostgreSQL 17 |
| `bun test tests/permissions.test.ts` | 11 pass; the new route is in the policy table |

- `GET /api/businesses/:businessId/customers/:customerId/ledger` reads one
  customer's statement from the documents: finalized invoices are debits,
  payments and credit notes are credits. The balance is never stored, an
  unallocated payment shows as an account in credit, and the ageing buckets
  come from due dates.
- The `/customers/[id]` screen is not wired to it yet. Its links still use the
  sample ids (`c-1042`), so the next step is the customer list and the dashboard
  links, then the screen itself.

## Test speed and CI triggers — 10 December 2026

**Status:** plain `bun test` went from **522 s to 88 s** with the same 163 tests
(161 pass, 2 skip). Typecheck passes. The real-Postgres path is rebuilt the same
way.

### What changed

The migration used to be replayed for every `freshDatabase()` call — 82 times in
a full run, about 6 s each on this machine. Now it runs once per test process
into a template, and each test gets a copy:

| Backend | Template | Copy per test |
| --- | --- | --- |
| PGlite (default) | one migrated instance, `dumpDataDir()` once | `new PGlite({ loadDataDir })` — about 0.5 s |
| Real Postgres | database `saas_tmpl_<pid>_<rand>`, migrated once | `create database … template …` — about 0.1 s |

Every test still starts from the same empty migrated schema, as `app_user`, with
RLS forced. `assertAppRole` still runs on every database handed out, so the
isolation checks are unchanged. Old copies are released: three PGlite copies stay
open, and a Postgres copy is dropped once it is three generations old. Without
that, the first attempt ran the process out of memory (each loaded copy holds the
whole data directory).

### Times, measured on this machine

| Run | Before | After |
| --- | --- | --- |
| Full `bun test` (163 tests) | 522 s | **88.3 s** |
| `tests/settings.test.ts` (19 tests) | about 110 s | **21.6 s** |
| `tests/journal.test.ts` (8 tests) | about 45 s | **9.2 s** |

The ten slowest tests are no longer migration-bound; the slowest is the 5,000-row
import at about 2.1 s.

### CI

`.github/workflows/ci.yml` now triggers on `push`, `pull_request`,
`workflow_dispatch` **and** a nightly `schedule` (03:00 UTC) on `main`, so a
merge that starts no run is still tested within a day. The `push` trigger has no
branch filter: a push to any branch runs the workflow.

### Not verified

- **The nightly schedule has not fired.** It can only be observed after a night.
- **The real-Postgres template path has not completed here yet**; CI is the
  first real proof. `bun run test:pg` was started and its result is recorded
  below when it finishes.
- The 522 s baseline was measured on `6aaa6ae` with the same tests; the 88 s run
  is on the new harness. No test changed.

## Local Postgres and the real path — 3 December 2026

**Status:** the app now runs locally on real PostgreSQL 17 with one command, the
full auth journey passes against it, and the gaps that path exposed are fixed.
Nothing is deployed and real email delivery still does not exist. Phase 1b has
not started.

### One command

`bun run dev:db` starts a local PostgreSQL 17, applies migrations, gives
`app_user` its login password, seeds a demo user and business, writes
`.env.local`, and prints the app, outbox and database URLs. It uses
`docker-compose.dev.yml` when Docker is present; otherwise it runs a real
PostgreSQL binary through the dev-only `embedded-postgres` package (downloaded
into `node_modules`, data in `.devdb/`, loopback only). `--status`, `--stop` and
`--reset` are documented in `README.md`, which now covers a Windows machine with
no database installed.

### Bugs the real path exposed, and what changed

1. **The real-Postgres test harness was not running as `app_user`.** `pg` lets a
   `connectionString` override explicit `user`/`password` fields, so the pool
   connected as the superuser owner while the test asserted otherwise. Every RLS
test in that mode would have run with RLS bypassed. The harness now builds the
   connection from host/port/database with `app_user` credentials and still
   fails loudly if `current_user` is wrong.
2. **CI was red, not green.** Run **47196662075** on `b82d021` failed at
   **Tests on real Postgres** (job 144576559415); the migration, build, server,
   click-through, axe, keyboard and auth-journey steps were all skipped. That
   was the harness bug above. The previous progress note had recorded that no CI
   run had been seen, so nothing claimed the opposite.
3. **The RLS table check counted other schemas.** `pg_class` without a namespace
   filter returned 50 rows on a real server (leftover test schemas) instead of
the 10 expected. It is now scoped to `current_schema()`.
4. **Journal entry numbers sorted as text.** The real-Postgres concurrency test
   expected `1…10` and got `1, 10, 2…`; the query now orders by the integer.
5. **`next dev` answered 500 on every route.** The startup environment check
   reached the email outbox, dragging `node:fs/promises` into the instrumentation
   bundle. Provider policy (no filesystem) now lives in
   `src/server/email/policy.ts`; the outbox is imported lazily by the worker.
6. **Every real browser mutation was refused as cross-origin.** The check
   compared the `Origin` header with Next's rewritten `request.url`, which says
   `localhost` even when the browser opened `127.0.0.1`; verification answered
   403 from the browser. It now compares against the `Host` the client sent
   (and `x-forwarded-host`/`x-forwarded-proto` behind the proxy).
7. **Signup and login had no same-origin check at all.** Both now call
   `assertSameOrigin`, like the other mutations. `tests/http.test.ts` covers the
   rewritten-URL case, a foreign origin, a missing Host, a non-browser client and
   the forwarded headers.
8. **Recovery-code sign-in always failed with 500.** Migration 0003 granted
   `update` and an update policy on `recovery_codes`, then attached the
   append-only trigger, which rejects updates. Migration
   `0005_recovery_code_consume.sql` drops that trigger, and a new test proves a
   code signs in once, cannot be reused, and does not block another code.
9. **The brand guard scanned the local outbox.** Once the app had queued mail,
   `bun run build` failed on `.outbox/*.json` (rendered messages contain the
   brand). The guard now skips `.outbox` and `.devdb`, both gitignored.

### The journey, actually run here

`bun run test:auth-e2e` against `next dev` and the embedded database passed
**13/13 steps twice in a row**: signup, link shown on `/dev/outbox`, verify,
sign in, 2FA setup with ten recovery codes, recovery-code sign-in, reuse of the
same code refused, one-time-code sign-in, a second device revoked from the
first, forgot and reset, sign-in with the new password plus a code, and lockout
with a 429 plus `Retry-After`. The script clears throttle counters at the start
so the lockout step does not poison the next run.

### `/account` while signed in

`bun run test:a11y:account` signs up, verifies, signs in and creates a business
so the switcher is present. axe: **6 runs (2 themes × 3 widths), 0 findings**.
Keyboard: **5 stops, all with a visible ring, none off-screen, no flags**. Report
in `docs/a11y/account.json`. The Next dev-tools portal is excluded from the tab
sequence; it is not app UI.

### Tests

- `bun test` on PGlite — **88 pass, 2 skip, 0 fail** (10 files).
- `bun test` with `TEST_DATABASE_URL` on real PostgreSQL 17 — **90 pass, 0 fail**;
  the two concurrency tests that PGlite skips actually ran.
- `bun run build` with the seven brand values — pass.
- `bun run typecheck` — pass.

### CI

Run **47209068920** on `0245b81` is **green**, and every step executed rather
than skipped: typecheck, PGlite tests, **Tests on real Postgres** (8 s — the
step that failed in run 47196662075 and skipped everything after it), the build,
the production server, the click-through (9/9), axe (84 runs, 0 findings), the
keyboard pass (3 known heuristic flags) and the **auth journey click-through**.
That workflow's readiness probe had also been broken (`curl -f` on a route that
answers 401), which `0245b81` fixes.

### Still not verified

- **Real email delivery: NOT done.** Still a file outbox.
- **Nothing is deployed.** No host, domain or database credentials exist, and
  `scripts/prove-rls.mjs` has never run against a hosted database.
- **The account audit ran against `next dev`**, not a production server, because
  `/dev/outbox` is development-only. The dev-tools portal was excluded by hand.
- **Rate limits are per process**, and the journey's lockout is per IP on this
  machine.
- **The embedded database is development-only**; it is not the staging path.

## Phase 1a fixes — 3 December 2026

**Status:** items 1–6 are built and committed. Item 7 is this report. Nothing is
deployed and **real email delivery still does not exist**. Phase 1b has not
started.

### What changed, one commit each

1. **The database suite runs on real Postgres too** (`12dc9d5`). The harness
   keeps PGlite as the default and, when `TEST_DATABASE_URL` is set, creates a
   throwaway schema per test process, logs in as `app_user` and runs the same
   migration SQL. CI runs the whole suite twice against a `postgres:17` service.
   New RLS tests cover a forged journal line naming another business, a
   cross-tenant membership delete, and two real-concurrency idempotency races
   that are skipped without a real server.
2. **Throttling and lockout** (`982304c`). Per-address and per-IP counters on
   login, TOTP, signup, password reset and verification resend, with exponential
   backoff (30 s doubling to 15 min), a temporary lock, `Retry-After`, and an
   append-only `security_events` trail that stores only hashes. Known and unknown
   addresses get the same answer.
3. **2FA recovery codes** (`7590af0`). Ten single-use `XXXXX-XXXXX` codes shown
   once at confirmation, stored only as SHA-256 hashes, consumed atomically at
   sign-in. `docs/account-recovery.md` states that support cannot disable 2FA
   without verified identity.
4. **Local email queue** (`5242c64`). Verification and reset messages are
   rendered from the brand config and inserted into `email_queue` **inside the
   same transaction** as the signup, resend or reset that caused them, so a
   rolled-back action queues nothing. A secret-protected worker
   (`POST /api/email/cron`) claims due rows, retries with backoff up to five
   attempts, recovers rows abandoned in `sending` for over five minutes, and
   clears the body once delivered. The only provider is a file outbox; a
   production server refuses to start unless `EMAIL_SANDBOX=1`,
   `EMAIL_PROVIDER`, `EMAIL_OUTBOX_DIR` and `EMAIL_CRON_SECRET` are all set.
   `src/server/email/providers/README.md` explains how a real adapter plugs in.
5. **Auth UI** (`0cebc8d`). Signup, sign-in, email verification, forgot-password
   and reset screens call the real API; the account page lists live sessions
   (revoke one, sign out other devices), switches business, and turns on 2FA with
   its recovery codes. No response returns a verification or reset token any
   more. `scripts/auth-e2e.mjs` walks signup → outbox link → verify → sign in →
   sign out → reset → sign in again, and runs in CI.
6. **One staging path** (`bd683ba`). `docs/staging-runbook.md` covers Docker
   Compose on a VPS only, in the order things must be created, and
   `scripts/prove-rls.mjs` checks tenant isolation on a deployed database as
   `app_user` inside a transaction it always rolls back.

### Checks actually run for these fixes

- `bun run typecheck` — pass after every file, every step.
- `bun test` on PGlite — **82 pass, 2 skip, 0 fail** across 8 files. The two
  skips are the real-Postgres-only concurrency tests.
- `bun run build` with the seven brand values — pass; `/api/email/cron` and
  `/dev/outbox` are dynamic routes.
- axe audit against a production server — **84 runs (14 screens × 3 widths ×
  2 themes), 0 findings**; `docs/a11y/report.json` is `[]`.
- Keyboard pass — 14 screens including the five auth screens. Three flags, all
  the script's "only N stops" heuristic on very short pages (forgot-password 4,
  verify-email 2 without a token, reset-password 4). Skip-link-first on 6 of 14
  screens is unchanged from Phase 0. No focus trap and no off-screen stop.

### Not verified — read this before trusting any of it

- **Real email delivery: NOT done.** It needs a provider account, an API key and
  a verified sending domain with SPF/DKIM. Today a message is written to a local
  JSON file; a real user cannot receive a verification or reset link.
- **No test on this machine ran against a real Postgres.** The real-Postgres
  path exists in the harness and in CI, but this machine has no Postgres server,
  so every number above is PGlite. I did not see a CI run for these commits.
- **The auth click-through has not been executed here.** It needs a database and
  a running server; it is wired into CI and has never run on this machine.
- **Nothing is deployed.** No host, domain, database or email credentials exist.
  `scripts/prove-rls.mjs` has never been run against a deployed database.
- **`/account` was not audited by axe or the keyboard pass**, because it redirects
  to `/login` without a signed-in browser session.
- **The 2FA screen was not clicked through with an authenticator app.** The
  service tests cover confirmation and recovery codes; the UI path is unexercised.
- **The rate limits are per process.** Correct for one container; two replicas
  would each keep their own counters.
- **Recovery-code delivery:** the codes are shown once in the browser and never
  emailed, so losing them is unrecoverable except through the documented manual
  identity check.

## Phase 1a — foundation: tenancy, auth, permissions, audit, money and ledger

**Date:** 2 December 2026
**Status:** built and tested locally. **Not deployed to staging** — no host or database credentials were available, and Freebuff Sites cannot host a Node server with Postgres. Phase 1b has not started.

### Two fixes first (commit `4b431cd`, separate from the phase)

- **Brand environment is required in production.** All seven values (`NEXT_PUBLIC_BRAND_DOMAIN`, `NEXT_PUBLIC_SUPPORT_EMAIL`, `NEXT_PUBLIC_EMAIL_FROM`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_LEGAL_ENTITY`, `AUTH_CALLBACK_URL`, `PADDLE_WEBHOOK_URL`) are checked by `scripts/env-check.mjs` during `bun run build` and again at startup by `src/server/env.ts`; a missing value fails with every missing name listed. Development falls back only to `example.com` placeholders. Nothing defaults to a real domain.
- **Legal pages are marked draft while the entity is a placeholder.** `/terms` and `/privacy` show a visible "DRAFT, not for publication" notice whenever the legal entity is the placeholder, and a production build fails if the placeholder is still set (verified in both directions).

### Shipped

- **Schema and migrations.** `db/migrations/0001_foundation.sql` creates users, sessions, email tokens, businesses, memberships, audit log, accounts, number sequences, journal entries and lines, with checks, composite foreign keys and append-only triggers. `scripts/migrate.mjs` applies migrations in one transaction each and records them in `schema_migrations`; `scripts/bootstrap-role.mjs` gives the non-owner app role a password from a secret without putting it in SQL text.
- **Forced row-level security.** The app connects as `app_user`: NOLOGIN until bootstrapped, `NOBYPASSRLS`, owns nothing. Every table has `ENABLE` **and** `FORCE ROW LEVEL SECURITY`, and every tenant policy is scoped `to app_user` on the transaction-local `app.business_id`. Identity lookups use narrow settings (`app.user_id`, `app.login_email`, `app.session_token_hash`, `app.email_token_hash`) rather than a bypass role. Posted financial rows and audit rows cannot be updated or deleted: the privilege is revoked and a trigger refuses the change for any role that has it.
- **Tenancy and memberships.** `createBusiness` creates the business, the owner membership, a nine-account starter chart and the journal sequence in one transaction, then writes the audit row. `requireContext` resolves the caller's role from the database and returns 404 for non-members; the tenant id never comes from a request body.
- **Auth.** Email/password with scrypt (`node:crypto`), email verification, password reset (revokes every session), opaque session tokens stored as SHA-256 hashes, optional TOTP 2FA (`node:crypto` HMAC, ±1 step), and logout. Cookies are `HttpOnly`, `SameSite=Lax`, `Secure` in production.
- **Roles and permissions.** Six roles (owner, admin, manager, sales, accountant, viewer) over twelve permissions. Each route's required permission lives in one table (`ENDPOINT_POLICIES`), and two tests keep it honest: one scans every `route.ts` for exported handlers and fails if a handler has no policy; the other fails if a policy names a route that does not exist. A matrix test checks every role against every endpoint, and integration tests prove viewers cannot invite and non-members cannot see a business.
- **Audit log.** Written in the same transaction as the change, with actor, action, entity, before and after. Append-only, tenant-scoped, readable by owner/admin/accountant.
- **Money.** Integer minor units plus currency; exponents for 0-, 2- and 3-decimal currencies; half-up rounding away from zero; quantity × price, percentage discounts, largest-remainder discount allocation, and both tax-exclusive and tax-inclusive maths in one module (`src/domain/money.ts`). The inclusive path derives tax from the net so net + tax always equals the gross exactly.
- **Double-entry ledger.** Posting validates balance in the service and again in a deferred database trigger at commit; lines carry their own currency; entry numbers are allocated per business; an idempotency key returns the original entry on replay (including the concurrent-retry race). Trial balance is debit-positive, sums to zero, and throws loudly if it does not. History is append-only; corrections are reversing entries.
- **API.** `POST /api/auth/signup|login|logout|verify-email|password-reset/request|password-reset/confirm|2fa/setup|2fa/confirm`, `GET /api/auth/session`, `GET|POST /api/businesses`, `GET|POST .../members`, `PATCH .../members/:userId`, `GET .../audit`, `GET .../trial-balance`, `POST .../journal`. Mutations reject a foreign `Origin`. Responses are `no-store`.
- **CI.** `.github/workflows/ci.yml` now runs typecheck, the test suite, the build (which includes the brand guard and the production env gate), then the click-through, axe accessibility and keyboard passes against a production server. Brand values in CI are fictional `example.com` values.
- **Staging assets.** `Dockerfile` (Bun build, Node runtime, app runs as `app_user`), `docker-compose.staging.yml` (Postgres → migrate → bootstrap-role → app, app published on loopback only) and `docs/staging-runbook.md` with the post-deploy checks.

### Checks actually run

- `bun run typecheck` — pass.
- `bun test` — **56 pass, 0 fail** across money (19), RLS (11), permissions (10), journal (8) and auth (8). The database tests run the real migration SQL against PGlite, as `app_user`, with RLS and triggers active.
- `bun run build` — pass with the seven brand values set; 22 routes, including all 13 API handlers.
- Production server smoke test — `/dashboard` 200; `/api/auth/session` without a cookie 401 `{"error":{"code":"unauthenticated"...}}`.
- The brand guard and production environment gate ran as part of the build.
- **CI run 46998817366 on `c02d0fd` — pass.** Every step succeeded: typecheck, the 56 tests, the build (brand guard and env gate included), the click-through test, the accessibility audit and the keyboard pass, all against the production build.

### Not verified — read this before trusting Phase 1a

- **Staging was not deployed.** No host, domain or database credentials were available, and Docker is not installed on this machine, so the image was never built and the compose stack never started. `docs/staging-runbook.md` is the prepared path.
- **At the time of Phase 1a** no test ran against a real Postgres server; that gap is closed in the fixes above (`12dc9d5`), but the real-Postgres run itself was only ever executed by CI.
- **Email delivery still does not exist** (see the fixes section): messages are queued locally, and nothing leaves the machine.
- **Auth UI exists** since `0cebc8d` (signup, sign-in, verification, reset, 2FA, sessions). The product screens for tenancy and the ledger are still the Phase 0 prototype.
- **Rate limiting and lockout exist** since `982304c`; there is still no CAPTCHA.
- **TOTP has recovery codes** since `7590af0`; there is still no replay cache beyond the ±1 step window.
- **Exports are untested because they do not exist.** Cross-tenant isolation is tested for direct reads, joins, search (`ILIKE`), updates, deletes and forged inserts, but there is no export feature yet to test.
- **The a11y and keyboard reports were regenerated by CI, not inspected by me.** The scripts passed; I did not open the new JSON reports or re-review the screens, which are unchanged from Phase 0.
- **No backups, TLS or log shipping** are configured in the compose file.

### Next

1. Deploy this commit to staging with `docs/staging-runbook.md` and run its post-deploy checks.
2. Then Phase 1b, as scoped in `docs/saas-plan.md`.

## Phase 0 — design foundation and clickable prototype

**Date:** 1 December 2026, updated 2 December 2026 (brand renamed to Growza)
**Status:** complete, awaiting approval of the look. **Phase 1 has not started.** No backend, database, auth or billing code exists.

**Decisions locked:** brand **Growza**, held as a **working name only** — domain and trademark checks are open (`docs/design-notes.md` §2.7); Daftar kept as a documented alternative. Sample data and defaults are retail in the UAE/GCC (AED, 5% VAT) — **sample data only**; the core stays universal for any country, currency and tax system. English only.

### Shipped

- **Repository:** initialised, `main` branch, `.gitignore` covering dependencies, build output, env files, databases, keys and local tooling. Private remote `github.com/quademp11/SAAS` added and `main` pushed as a fast-forward (the remote's own `README.md` commit was kept; no force-push).
- **Design tokens:** OKLCH semantic palette with equal light/dark sets, one shipped brand (Growza, defined in `src/lib/brand.ts`), type scale, spacing, radius, three shadow levels, motion durations and breakpoints. All in `src/app/globals.css`.
- **Component primitives:** buttons (4 variants × 3 sizes), icon button, card, stat card with sparkline, badge/status pill, trend pill, field/input/select/textarea, switch, segmented control, progress, avatar, table (sticky header, hairline rows), empty state, skeleton, sheet, dialog, toast with undo, command palette, page header, section title. Gallery at `/design`.
- **Eight product screens** (mock data, real local interactions):
  1. Dashboard — trial banner, needs-attention strip, four KPIs with sparklines, sales-vs-expenses chart, payment-mix donut, recent invoices (table on desktop, cards on phone), top products, stock alert
  2. Invoice creation — customer combobox, payment terms, line editing with quantity steppers, per-line discount and VAT, live integer-minor-unit totals, add-item sheet, payment sheet, saved state
  3. Customer ledger (udhaar) — balance, credit-limit meter, ageing buckets, running ledger, receive-payment sheet with oldest-first allocation, reminder draft, open invoices
  4. Inventory — search, category filter, saved views, bulk selection, status pills, product detail sheet with movement history
  5. Profit & loss report — period switch, comparison toggle, KPI strip, revenue-vs-expense bars, category breakdown, report-builder preview, honest cash-basis footnote
  6. Onboarding wizard — five steps, progress rail, industry templates, first product, first customer, sample-data choice, success screen with checklist
  7. Pricing and checkout — monthly/yearly toggle, three-plan ladder, FAQ, simulated Paddle checkout in a dialog
  8. Vendor admin plans — separate plainer shell, plan catalog, business list with trial extension, draft version with diff, Paddle sync state, publish and rollback, security note
- **Extras:** `/design` system gallery, 54 screenshots (9 screens × 390/820/1440 × light/dark) in `docs/screenshots/`, reproducible Playwright capture script at `scripts/screenshots.mjs`, an axe accessibility audit at `scripts/a11y.mjs`, a 9-step click-through test at `scripts/e2e.mjs` and a keyboard pass at `scripts/keyboard.mjs`.
- **Docs:** `docs/saas-plan.md` updated with the THIN MVP, stack simplification review, Paddle approval checklist and Pakistan selling/tax section; `docs/design-notes.md` records the design decisions.

### Brand rename — Growza (working name), 2 December 2026

- **One source:** `src/lib/brand.ts` holds the name, tagline, logo placeholder, domain placeholder and support-email placeholder, and exposes them as translation keys through `t()`. The wordmark, page title and description, the design-system brand card, the pricing footer and the support link all read from it; no component, mock-data row, page title or metadata field spells the brand out.
- **Zero leftovers:** a case-insensitive search for the previous name across the repo (docs, workflows and scripts included; screenshots excluded because they are binary) returns exactly one hit — the working-name note in `docs/design-notes.md` §2.7. The a11y and keyboard reports were regenerated, so the old wordmark is gone from the JSON as well.
- **Script cleanup:** the dead `brand` localStorage key was removed from `scripts/a11y.mjs` and `scripts/screenshots.mjs` (the toggle it belonged to was deleted with the two-brand build). The axe audit is now 54 page loads — 9 screens × 2 themes × 3 widths — which matches the figure in the docs.
- **Name check, written up in `docs/design-notes.md` §2.7:** the Framer/Webflow “Growza” agency template, GrowZA in Johannesburg (`growza.co.za`), `growza.io` (performance agency), `growza24k.com` (Saudi agency) and the closest conflict, `growza.me` — a live Indian CRM/billing/udhaar product for small businesses. No accounting, invoicing or bookkeeping SaaS called exactly Growza was found. `growza.com` resolves to an unrelated personal site and `growza.app` to a “coming soon” page, so both are taken; ownership and price are unconfirmed. Trademark registers, app stores and social handles were not checked, and the “-za” reading as South Africa is recorded as a positioning risk.
- **Screenshots** regenerated after the rename — 54 files in `docs/screenshots/`, all showing the new wordmark.

### Brand config hardening, 2 December 2026

- **One config, environment-backed:** `src/lib/brand.ts` holds the name, legal entity, tagline, logo placeholder, brand colour roles, domain, support address, email sender and the app / auth-callback / Paddle-webhook URLs. Domain, sender, callback and webhook values are read from environment variables (`.env.example`), so moving domains is a deploy change; `NEXT_PUBLIC_*` values are inlined at build time. The design-system brand card shows logo, domain, support address, email sender, legal entity and app URL from that config.
- **The build fails on a hard-coded name:** `scripts/brand-guard.mjs` (`bun run test:brand`, also the first step of `bun run build`) imports the name from the config rather than repeating it, checks every rename-critical field is present, proves an environment override is applied, and scans every non-doc text file for the name. Verified in both directions: it passes on the repo and exits 1 with file and line when a probe file hard-codes the name.
- **Checklist:** `docs/rebrand-checklist.md` covers the repository edit, domain and DNS, SPF/DKIM/DMARC, sender and aliases, OAuth/callback URLs, Paddle (statement descriptor, checkout domains, webhook secret), legal pages, PDF and email templates, favicon/logo/OG/PWA assets, app-store names later, and the cutover order. Items that do not exist yet in this prototype are marked **(later)**.

### Stack used for the prototype

Next.js 15.5.29 (App Router), React 19.3.1, TypeScript 5.9.3, Tailwind CSS 4.3.5, lucide-react. Playwright 1.65.2 and @axe-core/playwright 4.14.1 are dev-only dependencies for screenshots, the audit and the flow test. No UI kit, no chart library — charts are hand-built SVG on the tokens.

### Checks actually run

- `bun run typecheck` — pass, no errors.
- `bun run build` — pass, 12 routes, 103 kB shared JS.
- Production server (`next start`) served every route with HTTP 200; screenshots were captured against it, not the dev server.
- 54 screenshots generated; every one opened during review at least once at 1440 and/or 390, with spot checks at 820 and in dark mode.
- Fixed during review: unlayered CSS overriding Tailwind utilities (Export button wrongly visible on phone), stretched empty card on the dashboard, cramped mobile invoice table, pricing/admin pages rendered as flex rows by the screenshot helper, inconsistent “needs attention” counts between dashboard and inventory.
- **Accessibility — `bun run test:a11y` (axe-core 4.14.1):** 54 runs (9 screens × light/dark × 390/820/1440) report **0 WCAG 2.0/2.1/2.2 A and AA violations** after the brand direction was chosen and the toggle removed. Full machine-readable output in `docs/a11y/report.json`. The first run (two-brand build) found 83 findings, fixed at the source rather than suppressed:
  - 137 contrast nodes: warning amber `0.63 → 0.545` and info blue `0.552 → 0.515` in light, muted grey `0.552 → 0.522` (it sat at 4.44:1, just under 4.5), Brand B muted/info darkened to match (now removed), and dark-mode danger buttons switched from white text on light red (2.8:1) to dark ink.
  - 48 `label-content-name-mismatch` nodes: the brand chip and the account link had aria-labels that omitted their visible text (the wordmark, the initials). The brand chip was removed with the toggle; the account link label now includes the initials.
  - 2 `scrollable-region-focusable` failures: every scrollable table wrapper now has `tabIndex={0}`, `role="region"` and a label.
- **Keyboard pass — `bun run test:keyboard`:** 0 flags across 9 screens (255 stops, all with a visible 2 px ring); modal focus stays contained and Escape returns focus to the trigger. Report in `docs/a11y/keyboard.json`.
- **Flow test — `bun run test:e2e`:** 9/9 steps pass on the production build. Covers an invoice (opening totals, quantity recalculation, adding a catalog item, recording a payment, saving), an udhaar payment (balance 8,420.00 → 0.00 plus a new ledger row), an admin price edit published as v5, and the dark theme persisting across a reload.

### Not verified — read this before trusting the prototype

- **Test coverage is narrow.** The E2E script asserts four flows in Chromium against a production build; there are no unit, component or visual-regression tests, and it assumes a server already listening on `SHOT_BASE` (port 3100 by default). CI now runs it on every push.
- **Accessibility is partly automated.** axe reports zero WCAG A/AA violations on the nine screens, and the keyboard pass (`test:keyboard`) checks focus order, rings and modal containment. What remains unverified: screen-reader phrasing (VoiceOver, NVDA), meaningful reading order, and `prefers-reduced-motion` (implemented but not exercised).
- **Only Chromium was tested** (the Playwright Chromium build). No Safari, Firefox, iOS Safari or real Android device.
- **Phone rendering was checked as emulated viewports**, not on a physical device.
- **Not every screen was reviewed at every size/theme.** All eight screens plus `/design` were reviewed at 1440 light; dashboard, invoice, ledger, inventory, report, pricing and admin were reviewed at 390 light; dashboard, invoice, pricing and admin were reviewed in dark. The remaining 820 and dark variants exist but were not individually inspected.
- **Interactions were not systematically clicked through.** The onboarding Continue and the screenshot states were exercised; sheets, dialogs, command palette, filters and the simulated payment were not each tested end to end.
- **The Daftar alternative was not built** beyond Phase 0's comparison; only Growza ships in the codebase. Its tokens, type pairing and mark remain documented in `docs/design-notes.md` §2.4 and §2.7.
- **CI verified.** `.github/workflows/ci.yml` ran on the push and passed (run 46911237274: typecheck, build, e2e).
- **No PDF, Excel or email output exists**; those buttons show toasts.
- **No persistence**: refreshing resets state; onboarding does not create anything.

### Known issues / deliberate limitations

- The mobile admin panel has no navigation to the other admin sections (only the plans screen was in scope).
- The inventory saved-view row scrolls horizontally on phone; “Expiring” and “Archived” sit off-screen.
- Tables switch to card rows at 820 px; tablet landscape at 900 px therefore shows cards rather than a table.
- Date fields are read-only text in the prototype to avoid a US-format native picker.
- The screenshot script hides the mobile action bar and reflows the fixed sidebar; images are therefore full-page renders, not literal viewport captures.

### Next

1. Your approval of the look. Growza is the working name; the domain and trademark checks in `docs/design-notes.md` §2.7 are still open, so treat another rename as possible.
2. Then Phase 1 — auth, tenancy and RLS, onboarding persistence, catalog, sales, udhaar ledger, expenses, reports, billing — with the §12 quality gates.
3. Nothing from Phase 1 starts before that approval.

---

## Hardening round — 4 December 2026

Five commits, in order, each with its own check:

| Commit | Change |
| --- | --- |
| `dfbbd97` | Every database suite proves it is `app_user` before it runs: `assertAppRole()` inside `freshDatabase()` for PGlite and real Postgres, two tests in `tests/rls.test.ts` (one asserts the guard resolves, one asserts it refuses a privileged connection), and `scripts/db-role-guard.mjs` as the CI step "Assert the app role cannot bypass RLS". |
| `e2b142c` | The real-Postgres suite gets its own throwaway cluster: `bun run test:pg` starts an embedded PostgreSQL 17 cluster in the temp directory on a free loopback port, creates `saas_test`, and deletes it afterwards. It refuses a cluster that contains `saas_dev` or matches `DATABASE_URL`'s database, so the dev cluster's roles and passwords are never touched and `dev:db` no longer needs a re-run. |
| `55bbd64` | `scripts/lib/seed-guard.mjs` + `tests/seed-guard.test.ts` (7 tests, two of which run the script and assert it exits before connecting): the seed refuses `NODE_ENV=production`, a missing or malformed URL, and any non-loopback host unless `--allow-remote` is passed. |
| `7f2db68` | `TRUSTED_PROXY` gates `x-forwarded-host`/`x-forwarded-proto` in `assertSameOrigin` and `x-forwarded-for` in `clientIp`; without it the check uses `Host` and `Origin` as sent. Tests cover a spoofed pair, a forwarded host that disagrees with `Host`, the accepted truthy values, and the IP header. Documented in `docs/staging-runbook.md`, `.env.example` and `docker-compose.staging.yml` (default off — that stack starts no proxy). |
| `59ec726` | `Dockerfile` gains a `prod-deps` stage (`bun install --frozen-lockfile --production`), the runtime stage copies `node_modules` from it instead of from the build stage, and the image build fails if `embedded-postgres`, `playwright` or `@axe-core/playwright` is present. `scripts/dep-check.mjs` checks the same classification plus the Dockerfile structure and runs in `bun run build`. |

### Checks actually run

- `bun test` — 101 pass, 2 skip (the two real-Postgres-only concurrency tests), 0 fail.
- `bun run test:pg` — 103 pass, 0 fail on the throwaway cluster; the dev cluster was not touched and `app_user` still logs in afterwards.
- `bun run typecheck` — pass.
- `bun run build` — pass, 12 routes, 103 kB shared JS; the build now includes `dep-check`.
- `bun scripts/dep-check.mjs` — pass.
- A production-only install in a temp directory (`bun install --frozen-lockfile --production`) contains `next` and none of `embedded-postgres`, `playwright`, `@axe-core/playwright`.
- `bun test tests/http.test.ts` (9 pass) and `bun test tests/seed-guard.test.ts` (7 pass) on their own.

### Not verified — read this before trusting the hardening

- **The Docker image was never built.** Docker is not installed on this machine, so the `prod-deps` stage, the absent-package check and the runtime stage are verified at the file level and by an equivalent production install outside Docker — not by a real `docker build`. The first CI or host build is the real proof.
- **Nothing behind a real proxy was exercised.** The `TRUSTED_PROXY` tests call `assertSameOrigin`/`clientIp` directly with synthetic requests. No request has gone through Caddy, so a misconfigured proxy that omits `x-forwarded-proto` would still present as a 403 in staging, not here.
- **`clientIp` now returns `null` for every direct request.** That is what happened for browsers before too (they send no `x-forwarded-for`), so per-IP throttling is unchanged in practice — but an IP-based limit therefore does not protect a direct-to-node deployment. The account/email limits are unaffected.
- **The seed guard proves refusal, not success.** The two script-level tests assert the exit code and message before any connection; the happy path (`bun run seed`) was not re-run after the change.
- **CI has not run these commits.** The role-guard step and the build-time `dep-check` are in the workflow and the build, but the last green CI run predates this round.
- **No browser flow was re-run.** The auth journey and E2E suite were not repeated; the changes touched same-origin checks, so the dev-server login was exercised only through the unit tests.

## Platform settings

`docs/platform-settings.md` is written and waiting for approval. It is a plan only: registry shape, AES-256-GCM secrets with an environment-only key and rotation, immutable versions with rollback, the runtime read path, check buttons, the go-live checklist, and the separate `admin/` app with its own login and mandatory 2FA. It also states the one real limitation up front: `NEXT_PUBLIC_*` values are compiled into the client bundle, so a registry change cannot alter client-rendered brand text until a later step (§6.3 of that file). Nothing from it has been built, and steps 1–2 stop for review before any admin UI.

## Platform settings — steps 1 and 2

Built from the approved plan, and stopped there: the admin UI and steps 3–7 are not started.

| Decision | Where it lives now |
| --- | --- |
| 1. Own admin app, role, login, 2FA | `admin_app` exists as a nologin role with write grants (`db/migrations/0006_platform_settings.sql`). The app and UI are step 3–4. `canUsePlatformSettings` is owner-only *and* requires enrolled 2FA. |
| 2. Database > environment > default; guards | `src/server/settings/resolve.ts` in that order; `store.ts` validates on write and read; dangerous settings need `confirm: true` and a passing check within 24 hours; `rollbackSetting` is one call. `DATABASE_URL` and `SETTINGS_ENCRYPTION_KEY` are not in the registry at all. |
| 3. Key in the host, rotation | `SETTINGS_ENCRYPTION_KEY` + `_PREVIOUS`, `bun run settings:keygen` / `settings:check` / `settings:rotate --apply`; runbook has the procedure and what a lost key costs. |
| 4. No real secret yet | No secret exists in any environment; tests use a fake key (`fake-provider-api-key-…`). |
| 5. Server-rendered brand | Root metadata, privacy, terms and the auth layout resolve the brand per request; email templates take the resolved view. Client bundle limitation is recorded below. |
| 6. Owner-only | `canUsePlatformSettings` and `assertPlatformSettingsOwner`; the support/finance/viewer matrix is tested. |

What exists: a registry of 10 keys (brand + email) with per-key validation and no
write path for anything not in it; AES-256-GCM secrets with a fresh IV, the setting
name as AAD and a key id that is safe to log; append-only versions, active pointer,
audit rows that never contain a value, check rows; a resolution cache keyed by
version; the publish/rollback engine; and the startup checks. The product app's role
has `SELECT` only on the settings tables and cannot write them.

### Checks actually run

- `bun test` — 120 pass, 2 skip, 0 fail (19 of them are `tests/settings.test.ts`).
- `bun run test:pg` — 122 pass, 0 fail; the write path works on real Postgres too.
- `bun run typecheck` — pass.
- `bun run build` — pass. Pricing, privacy, terms and the auth screens are
  `○ (Static)` with a 60-second revalidate, so a registry change shows within a
  minute without a deploy; API routes and the pages that need a session stay
  `ƒ (Dynamic)`.
- `bun run test:a11y` against that build — 84 runs, 0 findings.
- `bun run test:keyboard` — 3 flags, all pre-existing in the committed
  `docs/a11y/keyboard.json`: `/verify-email` has only 2 focus stops and
  `/reset-password` 4 (3 unique); the skip link is first on 6 of 14 screens.
  They are not caused by this round and are not fixed here.
- The production startup guard was observed: `next start` with
  `NODE_ENV=production`, no `SETTINGS_ENCRYPTION_KEY` and `EMAIL_PROVIDER=outbox`
  refused with both reasons, and the request answered 500. The same build with
  `EMAIL_SANDBOX=1`, an outbox directory and a generated key served pages and
  `/privacy` rendered `support@growza.test` from the environment fallback.
- The `TRUSTED_PROXY` off warning printed at startup as specified.

### Not verified

- **The admin app is not deployed anywhere.** It runs and was exercised
  locally (`admin/`), but there is no image, no host and no staging URL for it,
  and its `admin_app` database password only exists on this machine.
- **No client-bundle brand runtime.** `pricing` and `design` (both `"use client"`)
  still import the build-time `brand`; a database change does not reach them. The
  fix — passing the resolved brand from a server component or an endpoint — is
  the pending item, not done. `brand.domain` is also still environment-only.
- **No real email provider and no real secret.** The outbox is the only
  provider; `email.api_key` has never held a real key, so decrypting a
  production secret was never exercised outside the fake value.
- **Rotation ran once, with a fake secret, on the development database.** See
  the step 3 section below for the counts. No real provider key has ever been
  stored, and a rollback to a version from before a rotation still needs the
  previous key (historical versions are append-only and are not re-encrypted).
- **The Docker image was not built and the new Caddy service was not started.**
  No Docker on this machine: `deploy/Caddyfile`, the compose proxy setup and the
  "not reachable without Caddy" step are unverified. The production dependency
  install they rely on was checked outside Docker in the previous round.
- **CI is green for step 2.** Run 47419389254 (`e146ec1`) passed every step:
  typecheck, PGlite tests, real-Postgres tests, migrations, the role guard, the
  build, the production server, the click-through, a11y, keyboard and the auth
  journey. Two earlier runs failed first and were fixed rather than retried: the
  suite had to assert the registry default instead of a fixed `example.com`, and
  the test pools had to return idle connections. The step 3 commits add an
  `admin` job; its first run is recorded in the new section below.
- **Setting a value still needs a process restart or the 2-second cache window
  to expire; there is no push channel to running servers.** Each server process
  notices a publish within 2 seconds of its next read; that is a cache TTL, not
  realtime.

## Step 3: three checks and the minimal admin app (2026-12-04)

### 1. A product business owner cannot use platform settings

`tests/settings.test.ts` → **"a product business owner with 2FA cannot publish,
roll back or read a secret"**. It creates a real product user with
`totp_enabled_at` set, a business they created, and an `owner` membership, then
builds the strongest product-side identity possible (`role: "owner"`, 2FA
enrolled, a forged session token). It asserts:

- `canUsePlatformSettings` returns `true` for that shape — so the cheap check is
  not what protects the settings;
- `publishSetting`, `rollbackSetting` and `readSettingForAdmin` all throw
  `Only an admin session can use platform settings`;
- the product's own `app_user` connection cannot insert into `admin_sessions`
  (`permission denied`);
- only after `seedAdmin` creates a real `admin_users` row and a live
  `admin_sessions` row (TOTP verified for that session) do a publish and a
  masked secret read succeed.

The store verifies the actor against `admin_users` + `admin_sessions` on every
call (`assertPlatformSettingsOwner(db, actor)`), not just the role field. Tests
also cover support/finance/viewer, an owner who has not enrolled, a session
without `totp_verified_at`, an expired session and a disabled admin.

### 2. The connection leak was test-only

Confirmed by reading the call sites, not by assumption:

- `src/server/db.ts` `pgDb().transaction` gets a client, and releases it in a
  `finally` on success, on a thrown query, and after a failed `rollback`.
- `scripts/settings-rotate.mjs`, `scripts/bootstrap-role.mjs` and
  `scripts/migrate.mjs` each release in `finally`; the one-shot scripts end
  their pools.
- The leak was the test harness: `freshDatabase()` opens a new pool per test and
  nothing closed it, so each test kept one idle client for the whole run. With
  the 19 settings tests added, the real-Postgres job went past the server's 100
  connections and the concurrency test failed with `too many clients already`.

Application code needed no change, so no new application test was added; the
harness fix (`idleTimeoutMillis: 100` on test pools, commit `e146ec1`) is what
makes the real-Postgres job pass.

### 3. Time-based caching is back

- `revalidate = 60` on `src/app/privacy/page.tsx`, `src/app/terms/page.tsx`,
  `src/app/pricing/layout.tsx` and `src/app/(auth)/layout.tsx`; the root
  `force-dynamic` is gone.
- The build output confirms it: `/pricing`, `/privacy`, `/terms`, `/login`,
  `/signup` and `/forgot-password` are `○ (Static)` with `1m` revalidate.
- Pricing is a client page, so it no longer imports the build-time brand: its
  server layout resolves the brand from the registry and passes only the public
  support address through a small client context. A settings change reaches
  pricing within a minute, without a deploy.

### The admin app (`admin/`)

Separate Next app, own `package.json` and `bun.lock`, own port (3200) and cookie
(`__Host-admin_session` in production, `admin_session` on http localhost).

- **Login:** email, password and a 6-digit TOTP code, all three required on every
  sign-in; wrong password, unknown account and wrong code give the same message.
  Sessions are 8 hours absolute and 30 minutes idle; every request re-checks
  revocation, expiry, disabled state and that TOTP was verified for that
  session. Five failures per account or IP lock the login through the shared
  `auth_throttle` table (`admin_login`), doubling the lock on further failures.
- **Database:** `admin_app` only — the role created in `0006` and given a login
  by `db:bootstrap-role` with `ADMIN_APP_PASSWORD`. It has no tenant grants.
- **Bootstrap:** `admin/scripts/bootstrap-admin.mjs` (script `admin:bootstrap`)
  creates the first account, prints the generated password and TOTP secret once,
  refuses production without `--allow-production`, refuses a non-loopback
  database without `--allow-remote`, and refuses to add a second admin.
- **Settings:** grouped list with masked secrets (`•••• last4`), per-setting edit
  with a required reason, version history, a line diff of the newest two
  versions, and one-click rollback that publishes the old value as a new version.
  A dangerous key shows its recent-check badge and needs the confirmation
  checkbox plus a passing check to publish.
- **Checks:** URL reachability (HEAD to app, auth callback and webhook, recorded
  per key), provider-credential check, sender-domain status, and a test email
  that is really written through the outbox provider. Recent checks are listed.
- **Go-live:** derived from the database every load — key loaded, active secrets
  decrypt, required values are managed in the database, no invalid active
  version, URL check in 24h, test email in 24h, sender domain verified, an owner
  exists and every admin enrolled TOTP.
- **Design/a11y:** reuses the product's `globals.css` tokens and components.

### Checks actually run for this round

- `bun run typecheck` (product and admin) — pass.
- `bun test` — 120 pass, 2 skip, 0 fail, including the new product-owner test.
- `bun run build` (product, with CI-shaped env) — pass, route table above.
- `admin/ bun run build` — pass; `/settings`, `/checks`, `/go-live`,
  `/settings/[key]` and `/login` are dynamic, `/` redirects.
- `admin/ bun run test:a11y` against the local production server, signed in:
  **24 runs (4 screens × 3 widths × 2 themes), 0 findings**.
- `admin/ bun run test:keyboard` same setup: settings 14 focus stops,
  setting detail 9, checks 9, go-live 6; **0 stops without a visible focus ring**.
- A click-through against the local server: published `brand.support_email` twice
  (v1, v2), saw the 2-line diff, rolled back to v1 (published as v3); the
  provider check passed (`sandbox outbox writes to admin/.dev-outbox`), the test
  email was written to `admin/.dev-outbox`, and the Go-live page showed 5 of 8
  ready.
- `admin:bootstrap --email owner@admin.test` created the first owner and printed
  a password plus TOTP URI.
- Rotation drill on the development database: `settings:rotate` dry run
  `1 rewritten, 0 already current, 0 failed`; `--apply`
  `1 rewritten, 0 already current, 0 failed`; `settings:check` with only the new
  key then reported the active secret decrypts and one historical version still
  needs the key that wrote it.

### Not verified in this round

- **The admin app is not deployed and has no image.** It ran locally behind
  `next start`; no host, TLS, Caddy route or staging URL exists for it, and its
  `admin_app` password is a development value.
- **No real authenticator app was used.** Codes were generated from the seeded
  secret; a scan of the `otpauth://` URI on a phone was not performed.
- **The lockout was not observed reaching its lock.** The code path is shared
  with the product login and covered by that code's tests, but no test here made
  five failed admin logins and then showed the 429/lock window.
- **Session expiry and idle expiry were not observed in the browser.** Absolute
  and idle checks are in `sessionFromToken` and refused in the store test with an
  expired session, but no real 8-hour/30-minute wait was performed.
- **No real email provider, DNS or sender verification.** The sender-domain
  check will fail until a provider exists; SPF/DKIM/DMARC are not queried by this
  app, and the Go-live item stays blocked by design.
- **Rollback across a rotation needs the previous key.** Historical secret
  versions are append-only and are not re-encrypted by `settings:rotate`, so a
  rollback to a pre-rotation version requires `SETTINGS_ENCRYPTION_KEY_PREVIOUS`.
- **CI run 47429559166 on `1bdc64a` — pass**, both jobs: `verify` (typecheck,
  PGlite and real-Postgres tests, RLS role check, build with the brand guard and
  env gate, click-through, accessibility, keyboard, auth journey) and the new
  `admin` job (shared + admin install, admin typecheck, admin build). Run 19
  failed on both jobs and exposed two real problems: the settings resolver let
  `database()` throw in production before its fallback could run (so `/reports`
  and `/_not-found` failed to prerender in a build without `.env.local`), and
  the admin job had no root `node_modules` for `pg`. Both are fixed in
  `1bdc64a`; the resolver now catches inside `dbRow` and the startup checks skip
  the build phase.
- **No screenshots or visual review of the admin screens**, beyond the axe and
  keyboard runs.

## Phase 1b-i: setup, templates as data, sample data and the trial clock (2026-12-07)

Setup is now a real, resumable flow instead of a client-only wizard.

- **Draft and resume.** `GET/POST /api/onboarding` reads and saves a draft
  (`onboarding_step`, `onboarding_draft` and the settings columns on the
  `businesses` row). Saving happens before completion and creates no template
  rows, so a reloaded wizard shows exactly what was entered.
- **Completion is one transaction.** `POST /api/onboarding/:businessId/complete`
  applies the industry template, writes the tenant's tax rates, categories,
  units, modules and custom fields, loads the sample rows when asked and starts
  a ten-day trial. A business cannot be completed twice (`409`).
- **Sample data is marked.** Seeded customers, products and invoices carry
  `is_sample`, so `POST /api/businesses/:businessId/sample-data` can remove and
  reload them without touching real rows.
- **Checklist follows real rows.** `GET /api/businesses/:businessId/checklist`
  reports whether a product, customer, invoice and second member exist; it is
  not a stored set of ticks.
- **Data, not branches.** `src/domain/countries.ts` holds currency, tax defaults,
  timezones and fiscal year; `src/domain/industry-templates.ts` holds terminology,
  modules and starter rows (retail, pharmacy, salon, other); `src/lib/i18n.ts`
  holds the labels, including the country-specific name of the tax.
- **Permissions.** Saving a draft needs only a signed-in, verified member;
  completing and sample data need `settings.update`; the checklist needs
  `business.read`, so a viewer can follow setup but cannot finish it.

### Checks actually run for this round

- `bun run typecheck` — pass.
- `bun test tests/onboarding.test.ts` — 13 pass, 0 fail.
- `bun test tests/permissions.test.ts tests/onboarding.test.ts` — 24 pass, 0 fail.
- `bun test --timeout 60000` (whole suite on this machine) — 138 pass, 2 skip,
  0 fail, 141 tests across 13 files. The default 5s per-test limit times out
  about a hundred PGlite tests on this laptop under load; CI, which runs plain
  `bun test`, is the authority.
- **CI run 47855933196 on `081de5f` — pass, both jobs.** `verify`: typecheck,
  PGlite and real-Postgres suites, RLS role check, build, click-through,
  accessibility, keyboard and auth journey. `admin`: typecheck and build.

### Not verified in this round

- **The wizard was not clicked through in a browser.** The API has tests; the
  rewritten `src/app/onboarding/page.tsx` was only typechecked and built, not
  driven screen by screen.
- **No phone or real business used it.** Sample rows and the ten-day trial were
  exercised in tests only, and no reminder email exists for the trial end.
- **Sample data is retail-shaped for every industry.** Pharmacy and salon get
  their own fields and modules, but their starter rows are still the retail set.

## Fixes from 1b-i: wizard click-through, industry sample data, test timings (2026-12-07)

### A1 — the wizard in a real browser

- `scripts/wizard-e2e.mjs` (`bun run test:wizard`) signs up, verifies through the
  local outbox, signs in, and drives retail, pharmacy and salon through every
  step: Back and Continue, a country change that must move currency, tax naming
  and date format, the trade questions, sample data, review and finish. It
  reopens the wizard in a fresh context with the same cookies to prove the draft
  resumes on the server, then checks the dashboard checklist and removes/loads
  sample data with the one-click control.
- CI runs it on the production build before the auth journey (that journey ends
  by locking the IP out) and uploads `docs/wizard-screens` as an artifact:
  every wizard step plus the dashboard checklist at 390, 820 and 1440 px in both
  themes.
- Reviewing run 25's 108 screenshots found two real problems, both fixed: the
  sample-data banner squeezed its button text on phones, and the dashboard
  showed the prototype mock above a live checklist for a different business.
  A signed-in business now gets `src/components/live-dashboard.tsx`; signed-out
  visitors keep the prototype.
- The first CI run after the fix failed before the wizard step with
  `preload not found "./tests/setup.ts"`: the committed `bunfig.toml` still named
  the preload after the file was removed (Bun applies `setDefaultTimeout` per test
  file, not through a preload). The `bunfig.toml` deletion is part of this batch.
- CI then caught a real wizard bug: the draft only saved on Continue/Back, so a
  trade chosen on step 3 (and its answers) was lost if the browser closed before
  continuing — pharmacy and salon failed resume, retail passed only because
  retail was the stored default. The wizard now autosaves every change (debounced,
  serialised, and skipped on first load so opening the page creates nothing), and
  the test waits for the server draft before reopening the browser.

### A2 — sample rows shaped like the trade

- `db/migrations/0009_sample_shapes.sql` adds custom-field `key`,
  `customers.products.custom_fields`, and `business_staff`.
- Pharmacy seeds medicines with batch and expiry placeholders; salon seeds
  services plus three staff (Aisha Rahman, Bilal Khan, Nadia Yusuf); retail seeds
  branded products. Every sample row keeps `is_sample` and `business_staff`
  rows are sample-only, so removal stays one click.

### A3 — slow tests

Top ten on this machine (`bun test --timeout 60000`): password reset 7465 ms,
env provider-refusal 7098 ms, balanced sale 6578 ms, TOTP login 6467 ms,
throttled unknown address 6408 ms, recovery code 6308 ms, signup cap 6195 ms,
onboarding tenant isolation 6108 ms, production startup without a key 6058 ms,
bogus token 6036 ms. Each is a fresh PGlite database plus migrations; the work is
the migration, not the assertion.

Bun's `bunfig.toml [test] timeout` is ignored, and a preload does not reach later
test files' timeouts, so every test file that migrates a database now starts with
`setDefaultTimeout(30_000)` and a comment saying why. Plain `bun test` then
passes on this laptop and in CI without a flag.

## Phase 1b-ii: customers, products, suppliers, import, search (2026-12-07)

- **Customers** (`src/server/customers.ts`): name, phone, email, address, tax
  number, notes, credit limit (integer minor units) and payment terms, tags, and
  owner-defined custom fields validated on every write. Duplicate detection by
  phone or email normalises phone digits, and the quick-add form warns instead of
  merging. Archive and bulk archive set `archived_at`; nothing is deleted, so a
  future invoice can always render its customer. `create`, `update`, `archive`,
  `restore`, `bulk_archive` and `bulk_restore` write audit rows with before/after.
- **Products and services** (`src/server/products.ts`): name, SKU (unique per
  business, case-insensitively, empty allowed), barcode, category, unit, price,
  cost, tax rate, variants with optional SKU/price, track stock, tags and custom
  fields. Money is integer minor units end to end. Categories, units and tags are
  tenant rows; the form creates one inline from the dropdown. Archive also clears
  `active`.
- **Suppliers** (`src/server/suppliers.ts`): list, create, edit, archive, search.
- **Import** (`src/server/imports.ts`, `/import`): CSV and Excel are parsed on the
  server, columns are matched by header with a suggestion, and each row is
  validated with per-row, per-field errors. Dry run writes nothing; commit is one
  transaction with an `imports` row; undo archives exactly the rows that import
  created (`customers.import_id`/`products.import_id`) and marks the record
  undone. 5,000 rows insert in batches of 200 inside that transaction.
- **Search** (`src/server/search.ts`): Ctrl+K calls `/search`, which runs three
  capped, tenant-scoped queries plus a static page list. The palette falls back to
  local pages when signed out and shows "Nothing matches" otherwise.
- **Lists** (`src/components/records/records-screen.tsx`): one screen for all
  three resources with server pagination, sorting, text filter, archive status,
  tag/category filters, personal saved views, bulk archive/restore and CSV/Excel
  export. Export goes through `export.data` and repeats the current filters.
- **Permissions**: `customers.write`, `products.write`, `catalog.write` and
  `import.run` join the matrix (sales: customers; manager and above: products,
  catalogue, import; suppliers use `products.write`; exports use `export.data`;
  field definitions use `settings.update`). Every new route has an
  `ENDPOINT_POLICIES` entry, which the route-coverage test enforces by scanning
  `src/app/api`.
- **Labels**: every new heading, column, field, action, empty state, import step
  and palette string is a key in `src/lib/i18n.ts`.
- **Tests** (`tests/catalog.test.ts`): CRUD, archive/restore, custom-field types,
  duplicate detection, SKU uniqueness, pagination/sort/search, import dry run and
  commit refusal, 5,000-row commit and undo leaving hand-typed rows alone,
  cross-tenant reads/edits/duplicates/search, personal saved views, CSV escaping
  and the role matrix — all on PGlite locally and on real Postgres in CI.
- **Browser run** (`scripts/catalog-e2e.mjs`, `bun run test:catalog`): custom
  field + customer + product with an inline-created category, 200 rows with 5
  invalid (refused), 200 committed and undone, Ctrl+K search, CSV download, and a
  second business that sees nothing. It also writes screenshots of every new
  screen at 390/820/1440 px in both themes for review.

### Checks actually run for 1b-ii

- `bun run typecheck` — pass.
- `bun test tests/catalog.test.ts` — 18 pass, 0 fail, 5,000-row import + undo in
  about 10.7 s on this machine.
- `bun test` (whole suite) — 160 tests across 14 files: 154 pass, 2 skip,
  4 fail. All four were the permission-matrix expectation table, which still
  listed only the 1b-i endpoints; the table now covers the new routes and that
  file re-runs 11/11 green.

### Not verified in this round

- **Local browser runs are impossible here**: no Docker and no Postgres on this
  laptop, so the wizard and catalogue click-throughs run only in CI; screenshots
  are downloaded from the artifact and reviewed.
- **Invoices are untouched**: archiving a customer keeps history readable, but no
  invoice screen was pointed at the new fields (1c).

## 1b-ii close-out: CI, grading, slow tests (2026-12-09)

### CI

Runs **37** (push) and **38** (workflow_dispatch) on `f2840b1` are both **green**.
The catalogue click-through passed 6/6; the two `.first()` locators fixed the
strict-mode matches on the duplicate "New customer"/"New product" buttons and
the two "rows ready" labels.

Run **39** on `6841617` is **green**, both jobs. The catalogue click-through
passed 7/7, including the new signed-in axe and keyboard step.

### The wizard autosave bug, and two tabs

The draft used to save only on Back/Continue, so a trade chosen on step 3 was
lost when the browser closed. `aa37771` and `b4433c1` made every change autosave
(debounced, serialised), made the first render after loading the saved baseline,
and made a navigation save mark its snapshot saved so a pending timer cannot
write the old step back.

**Two tabs or devices: last write wins.** The draft is one row and the save is a
whole-row update; there is no version column, no merge and no conflict message.
The later save replaces the earlier one. This is documented in a comment on
`saveOnboardingDraft` in `src/server/onboarding.ts`; a version check is not
built.

### Screenshot review

Reviewed from the CI artifact in 390/820/1440 px and both themes: customers
(390, 1440, 820 dark), suppliers (390), products (1440, 390 dark), import (1440,
390, 390 dark). Two problems were fixed: the credit-limit column squeezed the
customer table on phones (now hidden below `md`), and every list shared one
empty-state icon (now Users, Package and Building2 per kind).

### Grading, item by item

| Spec item | Status | Proof |
| --- | --- | --- |
| Customer fields and custom-field type validation | Done | `tests/catalog.test.ts` "types are validated on write and unknown keys refused"; "validation rejects bad email, negative credit and unknown custom fields" |
| Duplicate detection by phone and email | Done | "duplicates by phone or email are reported, not silently merged" |
| Archive, never delete | Done | "create, edit, archive and restore keep financial history" (row still readable after archive) |
| Products, categories, units and tags, inline create | Done | "money is minor units, SKUs are unique and archive hides the row"; "tag normalisation de-duplicates case-insensitively"; e2e "an owner creates a category inline and a product with a price" |
| Suppliers | Done | "suppliers list, edit and archive" |
| CSV/Excel import: mapping preview, per-row errors, dry run, one-transaction commit, undo | Done | "CSV quoting and header mapping"; "dry run reports per-row errors and commit refuses them"; "an .xlsx workbook is parsed and imported like a CSV"; "5,000 rows commit in one go and undo archives only that import" |
| 5,000-row import test | Done | same test: 5,000 rows in one transaction, undo archives exactly those rows |
| Global search | Done | "search finds rows and pages, and never crosses tenants" |
| Server pagination, sorting, filters, saved views, bulk actions | Done | "list paginates, sorts and searches on the server"; "saved views are private to the member who saved them"; "bulk archive touches only the named rows" |
| CSV and Excel export respecting permissions | Done | "export rows are tenant-scoped and CSV escapes commas"; "an Excel export opens with the same headers and values"; role matrix in `tests/permissions.test.ts` |
| Cross-tenant tests for search, import and export | Done | search and export tests above, plus "another business cannot undo an import or see its rows" |
| Policy-table permission test for every new endpoint | Done | `tests/permissions.test.ts` "every exported route handler has an entry in ENDPOINT_POLICIES" and its reverse |
| Audit before/after | Done | the customer audit test asserts the update row contains the old and new name; product and supplier updates write `before` and `after` |
| Translation keys | Done | every new heading, column, action, import step and palette string reads `t()`; keys live in `src/lib/i18n.ts` |
| A11y and keyboard checks | Done | new step in `scripts/catalog-e2e.mjs`: 24 axe runs (4 screens × 2 themes × 3 widths) with **0 findings**, and a keyboard pass with **0 missing rings, 0 off-screen stops**; report in `docs/a11y/catalog.json` |

The shared `a11y.mjs` and `keyboard.mjs` scripts list these four routes but run
signed out, so they only ever audited the login redirect. The new step runs
inside the signed-in catalogue session, which is why it was added.

### Checks actually run for this close-out

- `bun run typecheck` — pass.
- `bun test tests/catalog.test.ts` — **21 pass, 0 fail** (18 before; the new
  Excel import, Excel export and cross-tenant import tests are the other 3).
- `bun test` (whole suite) — **161 pass, 2 skip, 0 fail**, 163 tests across 14
  files, 522 s on this laptop.
- `bun run build` with the CI brand values — pass.
- `bun run test:catalog` against that production build and a throwaway database
  — **7/7 steps**, 24 screenshots, axe 0 findings, keyboard clean.

### Ten slowest tests (this machine, `bun test`)

| Test | File | Time |
| --- | --- | --- |
| a reversing entry nets the account back to zero | journal | 7.78 s |
| 5,000 rows commit in one go and undo archives only that import | catalog | 7.67 s |
| suppliers list, edit and archive | catalog | 7.30 s |
| revokes one session, then every other session, keeping the caller signed in | auth | 7.08 s |
| sample rows take the shape of the industry | onboarding | 7.02 s |
| five wrong passwords lock the account, and a correct password is refused too | auth | 6.86 s |
| an unbalanced entry never reaches the database | journal | 6.78 s |
| a successful sign-in clears the counter | auth | 6.70 s |
| lists both devices and flags the caller's own session | auth | 6.61 s |
| a recovery code signs in exactly once | auth | 6.57 s |

Every one is a fresh PGlite database plus the full migration; the work is the
migration, not the assertion. All are under 8 s against the 30 s per-file
default, so none needs a longer timeout.

### Not verified

- **The new a11y/keyboard step has not run in CI yet.** It passed locally on
  Windows Chromium against a production build; the first CI run is this push.
- **The Excel export was read back with the same library that wrote it**, not
  opened in Excel or LibreOffice.
- **Import undo is a soft archive**, not a delete, by design; a row that was
  edited after import is archived with the rest.
- **Two tabs editing one wizard draft are last-write-wins**, with no version
  check and no warning.
- **The local browser run used the embedded development cluster** and a
  throwaway `saas_e2e` database, not a hosted Postgres.
- **Invoices are still untouched** (1c).

## Part C3: quality — 17 December 2026

**Status:** all C3 checklist items except screenshot re-review are done and ticked. Streamed exports and a PDF render check for clipped text are implemented and tested.

### What is built

- **Timestamp/date audit:** report and export dates use the business time zone; `tests/reports-timezone.test.ts` covers two business and two server time zones.
- **Performance:** migration `0016_performance_indexes.sql`; `tests/performance.test.ts` seeds 10,000 invoices, 20,000 expenses and 50,000 ledger rows on real PostgreSQL; all reports under 1 s.
- **PDF quality:** Noto Sans (Latin/Arabic) embedded, page numbers, brand footer, note wrapping; reconciliation tests read PDF text back. Detail column widened to avoid clipping.
- **Attachments:** 5 MB per file and 100 MB per business; `scanAttachment` virus-scan hook (no-op, documented).
- **Scheduled jobs:** `GET /api/businesses/:businessId/jobs/status` (owner/admin only) returns last successful run of email queue and recurring expenses; staging runbook section added.
- **Security:** `docs/security-audit.md`; rate limits on exports and the public invoice link; every endpoint has a policy.
- **Streamed exports:** all export routes (reports, expenses, customer statements, list CSV/XLSX) now send their bytes through a chunked `ReadableStream`; report PDFs and statements render to images in CI and fail on text overflow.
- **PDF render check:** `scripts/reports-e2e.mjs` renders every report PDF to PNG via `pdftoppm` and checks `pdftotext -bbox-layout` for words outside the page margins; images are uploaded as the `report-pdf-screens` artifact.

### Verified

| Check | Result |
| --- | --- |
| `bun run typecheck` | pass |
| `bun run test` (PGlite) | 277 pass, 3 skip, 0 fail |
| `bun run test:pg` (real PostgreSQL) | 36/36 files pass |

### Not verified

- **Screenshots** were not re-reviewed for C3 changes (automated render check covers PDF text overflow; visual review of screens still open).
- **Streamed exports** chunk the generated bytes over HTTP; generation itself still buffers in memory because the Excel/PDF libraries do not stream. Progress/cancel rely on the browser's download UI.
