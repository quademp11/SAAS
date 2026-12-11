# Global Business Management SaaS — Product & Engineering Plan

**Status:** Approved 1 December 2026 with four changes. **Phase 0 is complete** (design tokens, component library, eight-screen clickable prototype, `/design` page, screenshots). No backend, schema or database exists yet, and Phase 1 has not started.
**Owner:** you (vendor, based in Pakistan), building solo with AI assistance
**Launch language:** English only, but every string is a translation key and all layout uses logical CSS properties
**Subscription billing:** US dollars via a merchant of record
**Date:** 1 December 2026

> **Hosting decision, 3 December 2026.** §10 assumes Vercel + Neon. The built
> system is Docker Compose on one VPS with Postgres 17 in the same stack: the
> app holds a long-lived `pg` pool, migrations and the app-role bootstrap run as
> one-shot jobs, and the database must be reached as the non-owner `app_user`
> with RLS forced. `docs/staging-runbook.md` is the single deploy path. Treat
> the Vercel + Neon section as an alternative to re-plan, not as built work.

This file replaces an earlier Pakistan-only draft (PKR pricing, manual JazzCash/Easypaisa payments, five prototype screens). The brief has changed to a global product with per-business currency and tax, USD subscription billing, and a separate vendor admin application, so the plan is rewritten rather than patched. Nothing in the old draft is being carried forward by accident.

**How this document answers your 13 points.** The vendor admin panel needed its own section, so the numbering shifts after point 7:

| Your point | Section |
|---|---|
| 1 MVP scope and phases | §1 |
| 2 Tech stack with reasons | §2 |
| 3 Multi-tenancy | §3 |
| 4 Auth | §4 |
| 5 Data model | §5 |
| 6 Design system and prototype screens | §6 |
| 7 Multi-currency, global tax, USD billing, price sync | §7 |
| *Vendor admin panel (from the product brief)* | **§8** |
| 8 Sales entry | §9 |
| 9 Hosting and monthly cost | §10 |
| 10 Security and operations | §11 |
| 11 Quality plan | §12 |
| 12 Competition and the niche | §13 |
| 13 Risks and effort estimate | §14 |
| Decisions I need from you | §15 |

---

## 0. Product definition and non-negotiables

### 0.1 One paragraph

A global, online-only business management SaaS for **owners**, not cashiers. A business owner signs up on the website (an installable PWA, phone-first), answers a five-minute onboarding wizard about their business, and the product configures itself for their industry — modules, vocabulary, categories, units, tax defaults, custom fields and starter data, all as an editable starting point. They then run and review the business from anywhere: sales and invoices, inventory, purchases and suppliers, customer credit (udhaar / on-account), expenses, accounts, reports, and Excel/PDF export. Each business picks its own currency, country, tax rules, time zone, date and number formats, fiscal year and invoice numbering, so the same code serves any country without a code change. Internet is required. That is stated at signup, in the help centre and on the pricing page.

### 0.2 Who buys, and who does not

- **Buyer:** the owner or a family member who keeps the books — typically 1–3 locations, 1–15 staff, currently on Excel, a paper diary, WhatsApp, or a desktop POS with data trapped on one PC.
- **Not the buyer:** a cashier mid-queue. We are not a POS terminal. There are no shifts, registers, cash drawers, thermal printers or device pairing, and no offline mode.
- **Consequence for design:** the primary session is 10–20 minutes, in the evening or between other work, on a phone, reviewing and correcting. Speed of data entry still matters, but "open the app at 9pm and understand the month" matters more.

### 0.3 The three promises that decide whether this succeeds

1. **Flexible** — the system adapts to the business: industry templates, owner-defined custom fields, categories, units, tags, payment methods, expense categories, invoice status labels, modules on/off, a role builder, a configurable dashboard, saved views, a report builder, an invoice template designer and numbering formats. All of it through a fixed catalogue of extension points, never through tenant code or plugins.
2. **Easy** — five-minute onboarding, sample data so no screen is empty, a first-run checklist, a new sale in three actions, quick-add from inside any form, global search and a command palette, keyboard shortcuts, undo, plain-language errors, Excel/CSV import with per-row errors, in-app help and an optional tour.
3. **Beautiful** — a premium design system (tokens, light/dark, accessible contrast) and a clickable prototype of eight screens, approved by you **before** backend work starts.

### 0.4 Online-only, said plainly

- Signup shows: "This app needs an internet connection. There is no offline mode — your data lives on our servers so it is always up to date."
- If the connection drops: a persistent banner, the current form keeps its state in memory, and the save button explains that it will retry. **Writes never queue offline.**
- No service worker data cache of business records (only the app shell, so the app opens instantly and shows the offline banner).
- The help centre has a page titled "Does it work without internet?" whose first word is "No", followed by what to do (mobile data, a hotspot, or use a device with a connection).

### 0.5 Assumptions I made (correct me if wrong)

| # | Assumption | Why it matters |
|---|---|---|
| A1 | One **account** (person or company) owns one or more **businesses**; a subscription is bought by the account and its plan includes a number of businesses. | Drives the data model, the "businesses" plan limit, and how staff/accountants attach. |
| A2 | New businesses start with a **10-day full-feature trial, no card**, starting the moment onboarding is completed; one trial per business, at most one trial per account per 90 days. | Blocks trial farming without punishing a genuine second business. |
| A3 | Expired subscription = **read-only**: view, search, print, export everything; no writes. Nothing is deleted. | Needs enforcement in the service layer, not the UI. |
| A4 | Plan prices are **USD only**; tenants' own trading currencies are separate and irrelevant to billing. | Keeps Paddle's catalog and tax handling simple. |
| A5 | A business's **base currency is fixed once it has posted transactions** (change requires an explicit migration with an audit trail, or a new business). | Avoids rewriting history; honest limitation. |
| A6 | **E-invoicing mandates** (Saudi ZATCA, India IRN, EU ViDA, Malaysia MyInvois) are out of scope at launch; we produce compliant-looking PDFs and export files, not government submissions. | Determines which countries we can honestly sell into first. |
| A7 | Staff are invited **per business**; an accountant can be a member of many businesses across many accounts. | Real requirement for the accountant channel. |
| A8 | **No reference screenshots will be provided.** The design is calibrated against nine public sites studied directly (Stripe, Linear, Notion, Vercel, the shadcn dashboard example, Zoho Books, QuickBooks, Vyapar, Khatabook) — inspiration only, with no brand, copy or exact layout copied. `docs/design-notes.md` records which reference influenced each decision. | Replaces the earlier "wait for screenshots" assumption (approved 1 Dec 2026). |
| A9 | **Beachhead: retail in the UAE and wider GCC, English only; English-speaking Pakistan second.** The product stays universal underneath — any country, currency and tax system. | Sets the sample data (AED, 5% VAT) and pricing-page copy. Nothing structural. |
| A10 | **Two brand directions are proposed in the prototype** (name, colour, type, logo concept); the founder picks one. | Theming cannot freeze until one is chosen. |
| A11 | **Placeholder prices: $14 / $29 / $59 monthly, annual = 10 months** ($140 / $290 / $590). Every value editable in the admin panel. | Needed for the pricing screen and the admin plans screen. |

### 0.6 The correctness rules, restated as engineering law

These are non-negotiable and each has a named test in §12:

1. Money is **integer minor units** + currency + exponent; no floats anywhere, including exports and the client.
2. Every financial event posts a **balanced double-entry journal**, in the same transaction as the business record.
3. Financial records are **append-only**; corrections are new, linked reversing/adjusting records.
4. Every write that moves money or stock carries an **idempotency key**.
5. **Every** server endpoint/action checks permissions server-side, from the session only.
6. An **audit log** records who, when, before and after, for every mutation and every admin access.
7. **Tenant isolation** is enforced by Postgres RLS and proven by automated cross-tenant tests.
8. Rounding is **per currency** (0-, 2- and 3-decimal currencies) with one documented rule, tested against property-based cases.

---

## 1. MVP scope and phases

### 1.1 Rules of the road

- A phase ships only when a real owner can use it end to end, the gates in §12 pass, and the phase ends with a commit, a `PROGRESS.md` update and an honest **"not verified"** list.
- No phase runs at 80% while the next one starts. Scope is cut, not spread.
- **Phase 0 is a hard gate.** No backend, schema or feature work before you approve the look.

### 1.2 Phase 0 — Design foundation and clickable prototype (gate: your approval)

| Deliverable | Detail |
|---|---|
| Design tokens | OKLCH colour ramps; semantic aliases; type scale; spacing (4 px base); radius; 3 shadow levels + hairline borders; motion durations (120/160/200 ms) and easings; breakpoints. Light and dark are equal citizens. |
| Contrast & a11y baseline | WCAG 2.2 AA verified for text, borders and focus rings; `prefers-reduced-motion`; 44 px minimum targets on phone; visible focus everywhere. |
| Component primitives | ~40 components on the tokens (button, input, money input, combobox with quick-add, date picker, table, sheet, dialog, toast/undo, tabs, badge, tooltip, skeleton, empty state, stat card, chart wrapper, command palette, filter bar, stepper, dropzone). Built with Tailwind v4 + Radix, owned by us, not a locked template. |
| Clickable prototype | Eight screens (§6.4) at 390 / 820 / 1440 px, light and dark, with mock data, real interactions (sheet opens, totals recalculate, command palette works), skeleton and empty states shown on a toggle. |
| Screenshots | PNG for all eight screens × 390/820/1440 × two themes, plus a token sheet and a motion note. |
| Approval | You approve or redirect. Then tokens and primitives freeze as v1. |

Estimated: **2–3 weeks.**

### 1.3 The THIN MVP — the fastest honest path to a paid pilot

This is the cut I would ship first, and it is deliberately smaller than Phase 1. It answers one question: **will a real owner pay USD 14–29 a month for this?** Everything that does not help answer that is deferred, not deleted.

| Included | Detail |
|---|---|
| Signup and login | Email + password, verification, reset. No 2FA, no social login. |
| 10-day trial | Starts at onboarding completion, no card; in-app banner from day 6 and three emails. |
| Billing | Paddle checkout (monthly/annual), webhook-driven entitlement, read-only on expiry, cancel/resume. |
| Onboarding | One five-step wizard: business, country/currency, industry (one template), first customer/product, sample data. |
| Customers | CRUD, phone, opening balance, credit limit, search. |
| Products | Name, price, tax rate, unit, active. No SKU, barcode, categories or custom fields. |
| Invoices | Fast form, line and document discounts, one tax rate, cash/card/on-account, partial payment, PDF, WhatsApp/email share, void with reason. |
| Udhaar ledger | Per-customer statement, receive payment with oldest-first allocation, ageing buckets, reminder text. |
| Expenses | Amount, category (fixed list of eight), payment method, note, receipt photo. |
| Three reports | Sales summary, receivables ageing, profit snapshot (sales − cost − expenses). Date presets and CSV export. |
| Admin (minimal) | Plans and USD prices with Paddle sync, business list with plan/status/trial days, extend trial. |
| Platform | Shared Postgres + RLS, double-entry ledger, idempotency, audit log, per-business CSV/JSON export, PWA install. |

**Cut, and why that is safe for a pilot**

| Cut | What the owner does instead | Cost of cutting |
|---|---|---|
| Inventory: stock movements, valuation, low-stock alerts | Counts stock outside the app; the invoice still records what was sold | You cannot serve a shop that needs stock truth. Acceptable only if the first cohort is service-heavy or keeps stock on a separate sheet. |
| Purchases, suppliers, payables | Records supplier payments as expenses | Payables ageing is missing; a bookkeeper notices immediately. |
| Chart of accounts, trial balance, P&L statement | Uses the profit snapshot and exports to their accountant | Accountants will not recommend it yet. Fine for direct owner sales. |
| Tax periods, filing packs, compound taxes | One rate per business, shown on the invoice | UAE 5% VAT works; India GST and Saudi VAT do not. The launch list says so. |
| Report builder, saved views, dashboard layout, custom fields, role builder, invoice designer, numbering formats | Fixed reports, fixed columns, two fixed invoice templates, three fixed roles | This is the "flexible" promise deferred, not abandoned. Say "coming" honestly. |
| Imports beyond customers + products CSV | Manual entry with quick-add | Onboarding a 500-product shop is painful; cap the pilot at small catalogs. |
| Multi-location, multi-currency documents, barcode, WhatsApp Cloud API, emailed invoices, push, accountant portal | One location, one currency, `wa.me` sharing, print/PDF | None blocks a first paying customer. |
| Command palette, keyboard shortcuts, guided tour, undo | Ordinary navigation | Polish deferred; the visual quality bar is not. |

**Estimate: 5–7 weeks after Phase 0** for one developer with AI assistance — roughly a third less than Phase 1 — plus 1–2 weeks of hardening, legal pages and Paddle review. Realistic paid-pilot date: **7–9 weeks from an approved look**, versus 13–17 for the full Phase 1. The trade is explicit: the thin MVP can take money sooner, but it cannot serve an inventory-heavy shop or an accountant-led sale, so it is a learning instrument, not the launch product. Build it only if cash or feedback speed matters more than the first cohort's fit; otherwise the Phase 1 path below is the better first release.

### 1.4 Phase 1 — Signup to first subscription (the MVP that can charge money)

| Area | Included |
|---|---|
| Accounts & auth | Email/password, email verification, password reset, optional TOTP 2FA, session list and revoke, account/business switcher (§4). |
| Onboarding wizard | ~5 minutes: business name, country, currency, time zone, industry template, what they sell, tax registration (optional, free text per country), first customer/product (skippable), sample-data choice, "finish" → trial starts. Progress saved per step; resumable from email. |
| Industry templates | Retail, pharmacy, salon/barber, restaurant/café, wholesale/distribution, professional services, "start blank". Each is a versioned JSON document: modules, terminology overrides, categories, units, tax defaults, custom-field presets, chart-of-accounts seed, starter data. Copied into the business as editable rows; the business is never bound to the template afterwards. |
| Catalog | Products and services: SKU, barcode, name, description, category, unit, sale price, purchase price (optional), tax rate, track-inventory flag, reorder level, tags, custom fields, active/archived. |
| Sales & invoices | Fast invoice form (§9), walk-in or customer, line discounts, document discount, tax (inclusive/exclusive, multiple rates), multiple payment methods, partial payment, on-account, draft/hold, duplicate, void with reason, credit note. |
| Customers | CRUD, quick-add from any form, phone/email/address, opening balance, credit limit, notes, custom fields, 360° view (invoices, payments, balance). |
| Customer credit | Ledger per customer, receive payment with allocation (oldest first, editable), ageing buckets, statement PDF, reminder message. |
| Expenses & accounts | Expense entry with category (owner-defined), payment method, receipt attachment, vendor payee (free text at this phase), recurring flag with manual confirm; cash/bank accounts with balances; transfers. |
| Basic reports | Sales summary, top products, customer balances and ageing, expense summary, profit snapshot, cash position. Date presets, comparison to previous period, export. |
| Settings | Business profile and logo, currency/locale/time zone/date format/number format/fiscal year, tax rates and groups, payment methods, units, categories, tags, invoice numbering, invoice template (basic designer), users and roles, custom fields, modules on/off. |
| Billing | 10-day trial, in-app and email reminders, Paddle checkout for monthly/yearly, read-only on expiry, plan limits and usage warnings, invoices/receipts from Paddle, cancel/resume. |
| Vendor admin — essentials | Separate app: admin login with mandatory 2FA, plans and USD pricing (create/edit/retire), businesses list/search with plan, status, trial days left and last activity, extend trial, change plan, suspend/restore, audit log of every admin action. |
| Platform | Multi-tenancy + RLS, ledger core, idempotency, audit log, per-business export, PWA install, global search, command palette, keyboard shortcuts, first-run checklist, in-app help with tooltips and an optional guided tour, sample data, undo for non-financial destructive actions. |

Estimated: **8–10 weeks** (the largest phase; it contains the money core).

### 1.5 Phase 2 — Inventory, purchasing, suppliers

| Area | Included |
|---|---|
| Inventory | Stock on hand per location, append-only stock movements, adjustments with reason and permission, low-stock alerts, weighted-average cost, stock valuation report, stock movement report. |
| Purchasing | Supplier bills, optional purchase orders, receive goods (full/partial), purchase returns, landed cost (simple: freight as an extra line), payment terms. |
| Suppliers | CRUD, payable ledger, supplier payments with allocation, ageing, statement. |
| Barcode | Phone-camera scanning (BarcodeDetector with ZXing-wasm fallback) and keyboard-wedge scanner input; label sheet printing via browser print. |
| Reports | Stock on hand, movements, valuation, purchase summary, supplier payables, dead stock, gross margin by product. |
| Templates | Pharmacy adds batch/expiry and near-expiry alerts; restaurant adds recipes/ingredients (optional, phase 2 scope decision); salon stays service-only. |

Estimated: **4–5 weeks.**

### 1.6 Phase 3 — Accounting, tax summary, exports, accountant access

| Area | Included |
|---|---|
| Accounting | Per-business chart of accounts (seeded, editable), journal, general ledger, trial balance, P&L, balance sheet, simple cash flow, period locking, opening balances. |
| Tax | Tax rates and groups with inclusive/exclusive and compound components; per-line tax snapshot; tax summary by rate and period; input vs output; exempt/zero-rated; filing-period CSV/PDF pack. Country-specific rules are **data**, not code. |
| Exports | Everything to Excel/CSV at any time; PDF reports; an "accountant pack" (trial balance + ledgers + P&L + balance sheet + tax summary + AR/AP ageing) as one ZIP. |
| Accountant access | Read-only role, optional date-range scope, separate landing view, watermarked-on-request exports, all access audited, owner can revoke or time-box. |
| Flexibility completion | Report builder over whitelisted datasets, saved views and filters, configurable dashboard widgets, invoice template designer (full), role builder UI (if not already in Phase 1). |
| Multi-currency documents | Optional foreign-currency invoice/payment with an exchange-rate snapshot and realized FX gain/loss; base currency remains the books' currency. (See §7.1 for why this is here, not Phase 1.) |

Estimated: **5–6 weeks.**

### 1.7 Phase 4 — Reach and polish

PWA install education and push notifications where supported; WhatsApp sharing upgrades (Cloud API templates for invoice and payment reminders, with opt-in); scheduled report emails; multi-location consolidation; bank statement CSV import; public REST API and webhooks; regional price presentation; additional languages (translation files exist from day one; RTL layout is already CSS-logical); native shell decision if PWA proves insufficient; e-invoicing adapter for the first country that requires it.

Estimated: **3–5 weeks**, and only after real usage says which parts matter.

### 1.8 Deliberately left out, with reasons

| Left out | Why |
|---|---|
| Offline mode, local-first sync, conflict resolution | The hardest correctness problem in the product; incompatible with server-authoritative, append-only, idempotent money writes. Stated publicly. |
| Cashier/POS behaviour: shifts, registers, cash drawers, thermal printing, device pairing, customer-facing displays | A different product for a different user, with a hardware support burden we cannot carry solo. |
| Desktop/native apps | PWA covers install and phone-first; native is a Phase 4 decision. |
| Payroll, HR, attendance, rosters | Not in the stated need; deep local compliance per country. |
| Manufacturing, BOM, production orders | Wholesale and retail first; manufacturing is a separate template later. |
| Marketplace, storefront, online ordering | Our buyer wants to run their books, not sell through us. |
| Bank feeds (direct integrations), direct e-invoicing filings | Expensive per-country integrations; start with files the accountant already uses. |
| AI features (auto-categorisation, chat with your data) | Tempting, costly, and a distraction from money correctness. Revisit after Phase 3. |
| Custom code, plugins, per-tenant scripts | Flexibility comes from the fixed extension catalogue: fields, templates, statuses, reports, numbering, layouts. Never from running tenant code. |
| Hardware integrations of any kind | Out of scope by product definition. |
| Multi-entity consolidated accounting with intercompany eliminations | Phase 4+; consolidation reports, not automated eliminations. |

### 1.9 Definition of done for every phase

1. Feature works end to end at 390 px and 1440 px, on a real mid-range Android phone, not just a desktop viewport.
2. §12 gates pass; failures are reported, not hidden.
3. `PROGRESS.md` updated: shipped, stubbed, known issues, **not verified**.
4. One clearly named commit (or a short series) describing the phase.
5. A five-minute demo script a non-technical person can follow.
6. Any new permission, endpoint or money path has its test and its audit entry.

---

## 2. Tech stack, with reasons

Bias: **one language, boring parts, few services, cheap to run, and hard to get wrong with money.** Every choice below is one a solo developer plus AI can hold in their head.

| Layer | Choice | Why this, not something else |
|---|---|---|
| Language | **TypeScript, `strict`, end to end** (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, no `any` in domain code) | One language across UI, server, jobs, scripts and tests. Types catch a large class of money/shape bugs before runtime, and AI tools produce far more reliable TypeScript than cross-language glue. |
| Framework | **Next.js (App Router, current stable) + React** | Server components keep JS low on cheap Android phones; server actions remove an entire API layer for forms; one deployable unit; the deepest AI/ecosystem support of any React framework. Route handlers only where real HTTP is needed (Paddle webhooks, exports, file upload, signed asset URLs, future public API). |
| UI | **Tailwind CSS v4 + shadcn/ui on Radix + our own token layer** | shadcn gives accessible primitives we own and edit, not a locked admin template. Radix handles focus, ARIA and keyboard behaviour that is expensive to hand-roll. Tailwind v4's CSS variables map directly onto light/dark tokens. Icons: Lucide. |
| Charts | **Recharts**, wrapped in our own chart components | Declarative, responsive, good enough for dashboards and reports; wrappers keep every chart on the same tokens, tooltips and empty states. |
| API style | **Typed service layer + server actions; REST route handlers where HTTP is required** | No tRPC, no GraphQL in v1. `src/server/services/*` is the only place authorisation, validation and transaction boundaries live, so the same function serves a form, a job, a test and a future REST endpoint. Components never contain business logic. |
| Validation | **Zod** schemas shared by form, action and test | One contract, enforced on the client for UX and on the server as the authority. |
| Database | **PostgreSQL 16+ — Neon** (managed) | Transactions, `bigint`, JSONB, row-level security, partial indexes, PITR, branching for preview and restore drills. Everything the money model needs is native. |
| ORM | **Drizzle ORM + drizzle-kit**, raw SQL escape hatch | SQL-shaped and predictable, which matters when reasoning about `FOR UPDATE`, RLS session variables and report queries. Prisma's engine and migration model get in the way of RLS and hand-written reporting SQL. |
| Auth | **Better Auth** (Postgres adapter), self-hosted | Email/password, verification, reset, TOTP 2FA, session management, organisation-style invites — all in our database, no per-MAU cost, no identity data outside the tenant model. Fallback if it fights us: Auth.js + hand-rolled sessions. Never build crypto from zero. |
| Money | **`bigint` minor units + currency code + exponent table** | §5.3. No floats in DB, API, UI, PDFs or Excel. |
| Jobs / queue | **pg-boss** on a small always-on worker | Postgres-backed, so no Redis; transactional enqueue means a job exists only if the money write committed. Runs exports, PDF batches, reminder emails, trial transitions, imports, nightly backups, Paddle catalog reconciliation. |
| PDF | **`@react-pdf/renderer`** | Pure JS, no headless Chrome, deterministic, worker-friendly, fast enough for single invoices and 500-row batches. Same template spec also renders an HTML print route for browser print. |
| Excel / CSV | **ExcelJS** (read/write `.xlsx`), **Papa Parse** (CSV) | Real formatted workbooks, values not formulas on export so numbers never drift; per-row validation on import. |
| File storage | **Cloudflare R2** | Logos, receipts, custom-field files, exports, invoice PDFs. Tenant-prefixed keys, short-lived signed URLs, MIME/size limits, zero egress cost. |
| Email | **Resend** + React Email | Verification, reset, invites, trial reminders, invoice emails, dunning. Templates are code, versioned, previewable. |
| Billing | **Paddle Billing** (merchant of record) | §7.4. Works for a Pakistan-based seller, handles worldwide VAT/sales tax, subscriptions, dunning and chargebacks. |
| Hosting | **Vercel Pro** (app) + **Neon** (database) + **Fly.io** (worker) + **Cloudflare** (DNS/CDN/R2/Turnstile) | §10. Each is replaceable without touching domain code. |
| Errors / monitoring | **Sentry** (app + worker), **Better Stack** (uptime, logs, status page) | Error rate, slow queries, failed jobs, uptime, and a public status page. |
| Tests | **Vitest** (unit/integration), **fast-check** (property), **Playwright** (E2E), **axe-core** (a11y) | §12. |
| Package manager | **pnpm** workspace | Fast, strict, clean split between web, worker and shared packages. |

### 2.1 Repository shape

```
apps/web            Next.js: UI, server actions, route handlers, Paddle webhooks
apps/worker         pg-boss worker: exports, PDFs, emails, backups, reconciliation
apps/admin          Vendor admin app (separate deployment, separate domain, separate auth)
packages/db         Drizzle schema, migrations, RLS policies, seeds
packages/domain     Money, tax, ledger, permissions, numbering, templates — pure TS, zero I/O
packages/ui         Tokens, primitives, charts, layout shells
packages/config     eslint, tsconfig, tailwind preset
docs/               this plan, ADRs, PROGRESS.md, runbooks
```

The rule that keeps this sane for one developer: **`packages/domain` has no I/O and is exhaustively tested.** Everything else is glue, and glue is allowed to be boring.

### 2.2 Why not the alternatives

- **Laravel/Django + React:** two languages and two mental models; slower for a solo dev doing a UI-heavy product with AI help.
- **Prisma:** great DX, weaker fit for RLS session variables, `FOR UPDATE` and reporting SQL.
- **Supabase as the whole backend:** good Postgres and auth, but its client-SDK + RLS model pushes logic toward the browser; we want server-authoritative money. Use it only as Postgres if cheaper than Neon.
- **tRPC:** a second abstraction on top of server actions; adds ceremony without removing the service layer.
- **MongoDB:** financial documents and reconciliation want joins and multi-statement transactions.
- **Firebase:** no real relational accounting, weak reporting, poor fit for double-entry.
- **Microservices / separate API service:** premature. One app + one worker + one admin app is already three deployables; that is the ceiling for a solo developer.

### 2.3 Stack review: what a solo developer actually needs in Phase 1

The stack above is the target architecture, not the Phase 1 shopping list. Each service below is judged on one question: **does it remove more work than it adds for one developer in the first three months?** "Fewest moving parts" is the version I would ship to reach a paid pilot with the least operational surface.

| Service | Needed in Phase 1? | Simpler alternative | Verdict |
|---|---|---|---|
| **Vercel Pro** | Yes | One Fly.io machine or VPS running the Next.js standalone server behind Caddy. Saves ~$20/mo, costs TLS, CDN, preview deploys, instant rollback, cron and edge caching. | **Keep.** $20 is the cheapest ops time you will ever buy. |
| **Fly.io worker** | **No — defer** | Vercel Cron (Pro) hitting a protected route, with a `jobs` table claimed using `FOR UPDATE SKIP LOCKED`. Covers trial transitions, reminder emails, single-invoice PDFs and nightly exports in Phase 1. | **Defer to Phase 2**, when report generation, 500-invoice PDF batches or backups exceed the 300 s function limit. Adding it later changes no domain code. |
| **pg-boss** | **No — defer with Fly** | The same `jobs` table plus a cron tick. No second datastore, no worker deploy, no queue dashboard. | **Defer.** Adopt pg-boss when you need retries with backoff, concurrency limits or jobs longer than five minutes. A 30-line job runner is enough before that. |
| **Neon Postgres** | Yes | Any managed Postgres (Supabase, Railway, RDS). Neon's differentiator is branching: a preview database per pull request and a scratch branch for restore drills. | **Keep.** Branching alone pays for the ~$19. |
| **Cloudflare R2** | Yes, but small | Vercel Blob (one vendor fewer) or S3. Local disk is not an option on serverless. | **Keep R2** because Cloudflare is already in the stack for DNS/Turnstile and egress is free. Vercel Blob is a legitimate swap if you want one fewer account; do not put PDFs in Postgres. |
| **Better Auth** | Yes | Auth.js, or roughly a week of hand-rolled sessions, reset tokens, TOTP and revocation. | **Keep.** It runs in your database, has no per-MAU fee, and removes security-critical work you should not hand-roll. |
| **Resend** | Yes | Free tier is 3,000 emails/month; nothing simpler is reliable. | **Keep.** |
| **Sentry** | Yes (free tier) | Console and Vercel logs for a week. | **Keep the free tier.** You cannot fix what you cannot see. |
| **Better Stack** | **No** | Vercel's built-in checks plus a static status page on Cloudflare Pages. | **Defer** until customers need a status page. |
| **Separate admin deployment** | Yes, but on the same platform | A second Vercel project from the same monorepo with its own domain, environment and auth secret. No second host to learn. | **Keep the separation, reuse Vercel.** |

**Fewest-moving-parts Phase 1 stack:** one Vercel Pro project (app + cron) and one admin project, Neon Postgres, R2, Better Auth, Resend and Sentry free. Five accounts, two deployables, no queue service, no worker host. Everything deferred has a documented trigger and changes no domain code when added:

| Add | When |
|---|---|
| Fly.io worker + pg-boss | A job routinely exceeds five minutes, or you need retries/backoff and concurrency control, or nightly per-business backups begin. |
| Read replica | Measured p95 report latency or DB CPU justifies it — not before 300+ active businesses. |
| Redis | Only if rate-limit counters or job claiming measurably hurt Postgres. Probably never at this scale. |
| Better Stack / status page | First paying cohort, or the first incident a customer notices. |

---

## 3. Multi-tenancy

### 3.1 The decision in one line

**Shared PostgreSQL, `business_id` (tenant) on every tenant-owned row, RLS forced on every table, a non-owner app role without `BYPASSRLS`, and database-per-tenant reserved as a paid enterprise escape hatch.**

Terminology: a **business** is the tenant. An **account** owns businesses and holds the subscription. A **user** is a person with memberships in one or more businesses.

### 3.2 Shared vs database-per-tenant

| | Shared Postgres + `tenant_id` + RLS | Database (or schema) per tenant |
|---|---|---|
| Cost at 1,000 businesses | One database; roughly $250–550/mo (§10) | 1,000 databases/projects; realistically $1–5+ per tenant/mo (compute minimums, connection overhead) → **$1,000–5,000+/mo** |
| Isolation | Logical, enforced by Postgres + code discipline; a misconfigured policy can leak | Physical; a leak requires connecting to the wrong database |
| Migrations | One run, one version | 1,000 runs, drift, half-migrated tenants, long tails |
| Cross-tenant admin reporting | Trivial (with a dedicated audited path) | Fan-out queries and aggregation pain |
| Per-tenant restore | Filtered logical restore from a bundle (works; slower) | Trivial |
| Noisy neighbour | Possible; mitigate with timeouts, indexes, per-tenant rate limits, one heavy report queue | Contained |
| Connection pooling | One pool | Pool explosion at hundreds of tenants |
| Solo-dev operations | Low | High, multiplied by every task |
| Verdict | **Chosen** | Enterprise-only later |

Cost and operational risk decide it. A solo developer cannot run 1,000 migration targets; and at 1,000 businesses on a small-budget product, per-tenant databases consume the entire gross margin. The isolation risk of the shared model is real but **testable**, and §12 makes it a build-failing test rather than a hope.

### 3.3 How isolation is actually enforced (non-negotiable)

1. Every tenant-owned table has `business_id uuid not null references businesses(id)`.
2. `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` **and** `FORCE ROW LEVEL SECURITY` on every such table, so the table owner is subject to it too.
3. Policy: `USING (business_id = current_setting('app.business_id')::uuid)` for `SELECT/UPDATE/DELETE`; `WITH CHECK (...)` for `INSERT/UPDATE`.
4. The app connects as **`app_user`**: not the table owner, not superuser, **no `BYPASSRLS`**. Migrations run as a separate `migrator` role. (The most common way RLS is defeated in production is connecting as the owner.)
5. Every request opens a transaction and runs `select set_config('app.business_id', $1, true)` (transaction-local) before any query. The business id comes from the **verified session**, never from a request body, query string or header.
6. Services take one `ctx = { accountId, businessId, userId, role, permissions, writable }` built only from the session. No service accepts a tenant id argument.
7. Composite foreign keys include `business_id` (`foreign key (business_id, invoice_id) references invoices(business_id, id)`), so a row can never point at another tenant's parent.
8. Global/shared tables (`countries`, `currencies`, `industry_template_catalogue`, `plans`, `help_content`) have no `business_id` and are read-only to `app_user`.
9. A CI suite seeds two businesses and, for **every** table and endpoint, asserts: A cannot select/update/delete B's rows; an insert with a forged `business_id` fails; RLS is enabled *and* forced; `app_user` lacks `BYPASSRLS`; a service called with a mismatched context throws.
10. The vendor admin app **never** connects as `app_user` and never uses the tenant app's connection string (§8.4).

### 3.4 Enterprise escape hatch

If a customer later pays for dedicated infrastructure, they get a dedicated Neon project with the same schema, and a routing layer maps `business_id → connection`. The schema does not change, the app code does not change; only the connection resolver and the migration runner do. This is deliberately **not** built until someone pays for it.

---

## 4. Auth

### 4.1 Accounts and identity

- **Email + password.** Argon2id (or Better Auth's tuned default), minimum 10 characters, breached-password check, no forced complexity theatre.
- **Email verification required** before creating a business. Unverified users can log in but see only a verify screen.
- **Password reset:** single-use token, 30-minute expiry, hashed at rest, invalidated on use and on password change; the response never reveals whether an email exists.
- **2FA (TOTP):** optional for owners at launch, prompted during onboarding; recovery codes (10, single-use, downloadable); adding/removing 2FA requires re-authentication. **Mandatory** for every vendor admin user (§8.2).
- **Sessions:** database-backed, `HttpOnly; Secure; SameSite=Lax` cookies, 30-day rolling for owners, 7-day for staff and accountants, absolute cap 90 days; session list with device, IP, last seen; revoke one / revoke all; revoke-all on password change.
- **Rate limits:** login 5/min per IP and per email with exponential backoff; reset 3/15 min; verification resend 3/15 min; invite accept 10/hour; signup protected by Cloudflare Turnstile + disposable-domain checks.
- **CSRF:** server actions are origin-checked by Next.js; mutating route handlers require same-origin + `SameSite=Lax`; webhooks require signature verification (Paddle).
- **Re-authentication** (password or 2FA) required for: changing email/password, enabling 2FA, starting data deletion, changing billing plan, exporting all data, creating an API key.

### 4.2 Accounts, businesses, memberships

- `accounts` (billing entity) → `businesses` (tenants) → `memberships` (user × business × role).
- A user may belong to many businesses; a business switcher lives in the top bar and the command palette.
- An accountant can hold memberships across different accounts (their own account is just their login; the businesses belong to clients). This is why the subscription is on the account and access is via membership.
- Email is globally unique per user. Inviting an existing user attaches a membership; inviting a new person creates a pending invite.

### 4.3 Roles, permissions, role builder

- Built-in roles: **Owner** (one per business; billing, deletion, everything), **Admin**, **Manager**, **Sales**, **Accountant (read-only)**, **Viewer**, plus **Custom** roles the owner composes.
- Permissions are granular strings: `sale.create`, `sale.void`, `sale.discount.above_limit`, `invoice.update`, `customer.read`, `customer.credit_limit.change`, `inventory.adjust`, `purchase.approve`, `expense.create`, `report.financial.read`, `settings.roles.manage`, `settings.billing.manage`, `export.data`, `audit.read`.
- Roles are rows: `roles(id, business_id, name, permissions jsonb, is_system, version)`, validated against a **versioned permission catalogue** in code. A new permission appears in the role builder unchecked by default; removing one is a migration, not a silent break.
- Sensitive permissions are extra-gated with limits: discounts above a configurable %, void, stock adjustment, data export, billing.
- **Every** action/handler/job begins with `authorize(ctx, permission, resource?)` inside a `withAuth()` wrapper, so forgetting is structurally hard. A CI matrix test enumerates route × role and **fails the build** if an action has no policy.
- Read-only is enforced server-side. Hiding buttons is cosmetic, not security.

### 4.4 Staff invites

Email invite (or expiring link) → hashed single-use token (7 days) → sign up or log in → accept → membership created → audit entry. Pending invites are visible, revocable and re-sendable. Accepting an invite never grants access to any other business.

### 4.5 Accountant access

A deliberately constrained path, because accountants are a trust channel and a data-exposure risk:

- Read-only by default: `report.*.read`, `ledger.read`, `export.data`, no customer contact export unless the owner enables it.
- Optional **date-range scope** on the membership (e.g. "FY 2025 only"), enforced in the query layer, not the UI.
- Optional **expiry date** (auto-revoke after filing season).
- Separate landing view: business switcher, period selector, trial balance / P&L / balance sheet / tax summary / ledgers, export pack.
- Every export and login is audited and visible to the owner; exports can be watermarked with the accountant's email.
- One accountant seat included on mid plans; extra seats are an add-on (§7.5).

### 4.6 "View as this business" (owner consent)

The owner toggles **"Allow support to view my business with my consent"** (default **off**). When on, support can request a time-boxed, read-only view; the owner sees a notification with who, when and why, and can revoke. Impersonation is designed in §8.5, including the banner, the audit chain and the ban on writes.

---

## 5. Data model overview

### 5.1 Conventions

- `id uuid primary key default gen_random_uuid()`; `business_id` on every tenant-owned table; `created_at`, `updated_at`, `created_by`, `updated_by`.
- Money: `bigint` minor units + `currency char(3)` + exponent from `currencies`. No `numeric` money, no floats.
- Timestamps: `timestamptz` UTC. **Date-only** business fields (invoice date, expense date, period) are `date` in the business's local calendar, because "1 December" must stay 1 December after a time-zone change.
- Mutable business records carry `version integer` for optimistic concurrency; a conflict returns "someone else changed this, reload" rather than overwriting.
- Owner-editable enumerations (payment methods, expense categories, units, product categories, invoice status labels) are **lookup tables**; Postgres enums only for fixed internal states (subscription status, journal source type).
- Soft delete only where users expect undo (`deleted_at`), never for financial records — those are reversed, not deleted.

### 5.2 Tables, grouped

**Platform & tenancy**
`users`, `sessions`, `accounts` (billing entity), `credentials`, `verifications`, `businesses`, `memberships`, `roles`, `invites`, `business_settings`, `number_sequences`, `audit_log`, `idempotency_keys`, `files`, `feature_flag_overrides`, `usage_counters`.

**Catalog** — `products` (type product/service, sku, barcode, name, description, category_id, unit_id, sale_price_minor, purchase_price_minor, tax_rate_id, track_inventory, reorder_level, is_active, custom jsonb, version), `product_variants` (Phase 2), `categories` (self-referencing tree), `units` (name, symbol, decimal_places), `tags`, `product_tags`, `tax_rates`, `tax_rate_components` (for compound/multi-component taxes), `tax_groups`, `tax_group_members`.
**Parties** — `customers`, `suppliers` (same shape: name, phone, email, address, opening_balance_minor, credit_limit_minor, notes, custom jsonb, is_active), `party_contacts`.
**Sales** — `invoices` (number, customer_id, issue_date, due_date, status_id, subtotal_minor, discount_minor, tax_minor, total_minor, paid_minor, balance_minor, currency, exchange_rate, notes, custom jsonb, template_id, source, is_sample), `invoice_lines` (product_id, description, qty (decimal string), unit_price_minor, discount_minor, tax_rate_id, tax_rate_bp_snapshot, tax_base_minor, tax_minor, line_total_minor, cost_snapshot_minor), `invoice_payments`, `credit_notes`, `credit_note_lines`, `invoice_statuses` (owner labels mapped to a fixed lifecycle, §5.4), `payment_methods` (owner-defined label + system kind: cash, bank, card, wallet, cheque, on_account, other).
**Purchases** — `supplier_bills`, `bill_lines`, `bill_payments`, `purchase_orders`, `purchase_order_lines`, `goods_receipts`, `purchase_returns`.
**Inventory** — `locations` (default "Main"), `stock_movements` (append-only: product_id, location_id, qty_delta, unit_cost_minor, source_type, source_id, movement_date, reason, is_sample), `stock_adjustments`, `product_batches` (pharmacy).
**Money & accounting** — `accounts` (chart of accounts: code, name, type, parent_id, system_role, is_active), `journal_entries` (append-only: number, entry_date, memo, source_type, source_id, reverses_entry_id, posted_at, posted_by, is_sample), `journal_lines` (entry_id, account_id, debit_minor, credit_minor, currency, party_type, party_id, tax_rate_id), `expenses`, `expense_categories`, `payments` (money in/out), `payment_allocations`, `bank_accounts`, `bank_transfers`, `tax_periods`, `period_locks`.
**Flexibility** — `industry_templates` (catalogue + per-business copy), `template_versions`, `custom_field_defs`, `custom_field_options`, `document_templates`, `document_template_versions`, `saved_views`, `dashboard_layouts`, `report_definitions`, `onboarding_state`, `help_content`.
**Billing** — `plans`, `plan_versions`, `plan_prices`, `entitlements` (derived, cached), `subscriptions`, `subscription_periods`, `coupons`, `billing_events` (raw Paddle webhooks), `payment_failures`, `grandfather_rules`, `usage_counters`.
**Admin** — `admin_users`, `admin_sessions`, `admin_roles`, `admin_access_log`, `settings_versions`, `feature_flags`, `announcements`, `impersonation_grants`, `deletion_requests`, `export_jobs`.
**Import/export** — `imports`, `import_rows`, `import_errors`, `exports`.

### 5.3 Money representation and rounding

```ts
type Money = { minor: bigint; currency: string }; // 125050 = 1,250.50 for a 2-decimal currency
```

- **Currency table** holds the exponent: `0` (JPY, KRW, VND, CLP, ISK, XOF…), `2` (USD, EUR, GBP, AED, SAR, PKR, INR…), `3` (KWD, BHD, OMR, JOD, TND, LYD). Formatting uses the business's locale and number format; storage never depends on locale.
- **Parsing** is string → integer minor units with an explicit rounding mode (`half-up`), never `Number(x) * 100`.
- **Line arithmetic:** quantity is a decimal string; unit price is money. Line base = `round_half_up(qty × unit_price)`; line discount applied to base; tax computed on the discounted base (exclusive) or extracted from it (inclusive) using `rate_bp` (basis points, integer) with one documented rounding step; document totals are the **sum of stored line values plus a rounding-adjustment line**, never a second calculation.
- **Document-level discounts** are allocated across lines by largest-remainder so the sum of allocated discounts equals the document discount exactly (no lost or invented cent).
- **Property tests** assert: sum of lines == total; allocation never leaks a minor unit; reversing a document nets to zero; inclusive and exclusive tax on the same rate produce the same gross.
- Money is never `number` in domain code. The UI previews with the **same** pure functions the server uses; the server is authoritative.
- Exports write numeric cells with the currency's exponent so spreadsheets sum correctly, and include the currency code in the header.

### 5.4 The ledger (double-entry, append-only)

Every financial event posts one `journal_entry` with ≥2 `journal_lines` where `sum(debit) = sum(credit)` per entry.

| Event | Debit | Credit |
|---|---|---|
| Cash sale | Cash/Bank | Sales revenue, Tax payable |
| Credit sale (on account) | Accounts receivable (party) | Sales revenue, Tax payable |
| Cost of goods sold | COGS | Inventory |
| Customer payment | Cash/Bank/Wallet | Accounts receivable (party) |
| Supplier bill | Inventory or Expense | Accounts payable (party) |
| Supplier payment | Accounts payable | Cash/Bank |
| Expense | Expense account | Cash/Bank/Payable |
| Stock loss/adjustment | Inventory shrinkage | Inventory |
| Sales return / credit note | Sales returns, Tax payable | Cash/AR |
| Opening balances | respective assets | Opening balance equity |

Enforced rules:

1. `journal_entries` / `journal_lines` have `REVOKE UPDATE, DELETE` from `app_user` **and** a trigger that raises on `UPDATE`/`DELETE` (belt and braces for owner-role mistakes). The one documented exception: rows with `is_sample = true` may be purged, only while the business has no non-sample postings.
2. Corrections are new entries with `reverses_entry_id`; a void writes a reversing entry, never a delete.
3. A deferred constraint trigger checks debit = credit at commit, so multi-statement posting is safe.
4. Every entry carries `source_type`, `source_id` and the originating idempotency key, so a business event cannot post twice.
5. Journal entries are written **in the same transaction** as the business record. No outbox, no event sourcing: if the invoice commits, its posting commits.
6. Party sub-ledgers are journal lines with `party_id`, so the customer statement and the AR control account are the **same data**, not two calculations that can disagree.
7. `period_locks` block posting into a locked period; unlocking requires a permission and an audit entry.

**Reconciliation invariants (tested, §12):** trial balance sums to zero per business; AR control = Σ customer balances = Σ unpaid invoice balances; AP control = Σ supplier balances; inventory asset = Σ (on-hand qty × weighted-average cost) = stock valuation report; P&L profit = revenue − COGS − expenses computed both from the ledger and from operational tables; every invoice/bill/payment has exactly one posting or a reversal pair; closing an accounting period does not change any prior total.

**Owner-defined invoice statuses** are labels + colours mapped onto a **fixed lifecycle** (`draft → issued → partially_paid → paid`, plus `overdue` derived, `void`). A custom label cannot change posting, stock or receivable behaviour; only its display name and colour. This is the honest compromise between "the owner names their statuses" and "the ledger stays correct", and it is stated in the UI.

### 5.5 Idempotency

- `idempotency_keys(business_id, key, action, request_hash, response_status, response_json, created_at)`, unique on `(business_id, key)`.
- The client generates a UUID per user intent (form open → submit), so a double-tap or retry returns the **same** invoice.
- Write path: `BEGIN` → insert key `ON CONFLICT DO NOTHING` → if conflict, return stored response → else write + post + store response → `COMMIT`.
- If the process dies mid-write, the transaction rolls back and the key is free to retry; no half-posted invoices.
- Applies to: invoice create/void, payment create/allocate, credit note, stock adjustment, bill create, expense create, import commit, subscription change, admin plan publish.
- Paddle webhooks are idempotent by `event_id` (unique index), and every handler is safe to replay.

### 5.6 Custom fields

Two layers, because both "a row read is one row" and "reports must not explode" matter:

1. **Definitions:** `custom_field_defs(business_id, entity, key, label, type, options jsonb, is_required, default_value, show_in_list, sort_order, validation jsonb, is_active)` where `entity ∈ {product, customer, supplier, invoice, supplier_bill, expense}` and `type ∈ {text, number, date, dropdown, multiselect, checkbox, file, currency}`.
2. **Values:** a `custom jsonb` column on each entity, keyed by the immutable `key` (not the label), GIN-indexed. Optional expression indexes on hot keys, created from the field settings screen.

Why JSONB + definitions rather than EAV: lists with custom columns stay fast, a detail read is one row, and the report builder can select `custom->>'key'` with casts driven by the definition's type. Guardrails:

- Keys are `snake_case`, ≤40 chars, unique per `(business, entity)`, immutable after creation.
- Changing a field's **type** is blocked once values exist (offer "new field + migration" instead).
- Deactivating a field keeps historical values and hides it from forms.
- Values are validated against the definition on write (number → canonical decimal string, date → ISO date, dropdown → must be an option, file → a `files.id` owned by this business).
- Every export and report includes a schema sheet describing active custom fields, so a spreadsheet opened in a year still explains its columns.
- One registry drives list columns, detail view, form, import mapping and report builder.

### 5.7 Industry and invoice templates

**Industry templates are data, not code.** A versioned JSON document: `{schemaVersion, modules[], terminology{}, categories[], units[], taxDefaults[], paymentMethods[], customFields[], chartOfAccountsSeed[], starterData[], dashboardWidgets[]}`. Applying one **copies** it into the business as ordinary editable rows; the business is never bound to it. `template_versions` records what was applied so we can offer "your template has an update" without forcing it.

**Invoice templates are data too:** `{schemaVersion, page, blocks[], tokens, logoFileId, visibleFields[], footer, numbering, locale}` rendered by **one** React-PDF renderer (and one HTML renderer for browser print). Blocks come from a fixed catalogue (header, logo, bill-to, ship-to, meta, line table, totals, notes, signature, custom-field block, payment instructions, QR). Fields come from a whitelist. The designer edits order, visibility, colours from an approved palette, fonts from an approved list, labels and alignment — it never generates code, so every invoice stays printable, testable and safe.

### 5.8 Numbering, views, dashboard, reports

- **Numbering:** `number_sequences(business_id, doc_type, prefix, suffix, padding, next_value, reset_policy, date_tokens)`. Tokens include `{YYYY}`, `{YY}`, `{MM}`, `{FY}`, `{SEQ}`. Allocated with `SELECT … FOR UPDATE` inside the writing transaction; uniqueness is a DB constraint on `(business_id, doc_type, number)`. Gaps after rollbacks are documented and acceptable; duplicates are not.
- **Saved views:** `saved_views(business_id, entity, name, filters jsonb, columns jsonb, sort jsonb, is_shared, created_by)`. Filters are a typed DSL `{field, op, value}`, never SQL.
- **Dashboard:** `dashboard_layouts(business_id, user_id, widgets jsonb[])`, each widget `{id, type, config, size, order}` from a widget catalogue; per-user with an optional business default.
- **Report builder:** `report_definitions(business_id, name, dataset, dimensions[], measures[], filters, viz, is_shared)`. Datasets are whitelisted SQL views (`v_invoice_lines`, `v_stock_movements`, `v_journal_lines`, `v_expenses`…), so every report is a compiled, parameterised query with a business predicate, a row cap and a timeout. No user SQL, ever.

### 5.9 Settings versioning (the thing that makes "change it without code" safe)

Every admin-editable global document is versioned, validated and reversible:

```
settings_versions(
  id, scope ('global' | 'plan' | 'business' | 'template' | 'email'),
  scope_id, version, document jsonb, schema_version,
  published_by_admin_id, reason, change_summary,
  created_at, is_active
)
```

Rules:

1. A settings document has a **Zod schema in code**. Publishing validates against it; an invalid document cannot become active.
2. Publishing writes a **new row** and flips the active pointer in one transaction. Nothing is edited in place.
3. **Rollback** = publish a new version whose document equals the old one, with `reason: "rollback of vN"`. History is never rewritten.
4. A diff view (old vs new, field by field) and an affected-scope preview ("applies to 1,204 businesses; 37 are on a grandfathered plan") are required before publishing global changes.
5. Caches are keyed by `(scope, scope_id, version)`, so a publish is a cache-key change, not a cache purge race.
6. A bad change is contained: publishing is permissioned, audited and rate-limited (e.g. max 10 global publishes/hour), and the admin panel shows the last 20 versions with one-click rollback.
7. Plan changes additionally require a **Paddle catalog reconcile** step before they can be published to new subscribers (§7.5).

### 5.10 Modules, flags and precedence (three layers, one rule)

Three different things get confused constantly, so they are separate and resolved by one expression:

| Layer | Set by | Answers |
|---|---|---|
| **Plan entitlement** | Vendor admin, per plan version | *Did this business pay for the module?* |
| **Business module toggle** | The owner, in Settings | *Does this business want to see it?* |
| **Global flag / kill switch** | Vendor admin, per module | *Is it safe to serve right now?* |

**Effective visibility = entitled AND enabled by the owner AND not globally disabled.** Computed server-side once per request, cached per `(business, plan_version, settings_version)`, and used for both the menu and the permission check — so a hidden module is also a refused write, not just a missing link. Turning a module off **hides it and blocks new writes but never deletes data**; turning it back on restores the screens with history intact. A module disabled globally shows a plain-language maintenance notice instead of an empty menu, and its background jobs pause. Feature flags support percentage rollouts and business allowlists, and every flag read is logged with the flag version that was active, so "why did this business see that?" is answerable after the fact.

---

## 6. Design system plan and the prototype screens

### 6.1 Design principles

1. **Calm, dense, confident.** Whitespace and type hierarchy do the work; borders are quiet; colour carries meaning, not decoration. Reference feel: Stripe Dashboard clarity, Linear density and speed, Notion's forgiving structure, Vercel restraint.
2. **Phone-first, not phone-only.** Design 390 px first: bottom tab bar (Home, Sales, Stock, Reports, More), thumb-reachable primary action, sheets instead of modals, sticky action bar, 44 px targets, no hover-only affordances.
3. **Numbers are the interface.** Tabular figures, right-aligned money, one consistent currency treatment, sign and arrow always paired with colour.
4. **Fast feels trustworthy.** Skeletons that match final layout, never spinners in content areas; optimistic UI only for safe reversals (reorder, toggle), never for money writes; 120–180 ms micro-interactions; `prefers-reduced-motion` respected.
5. **Every empty state teaches.** One sentence of what this is, one primary action, and (where useful) "see it with sample data".
6. **Errors are plain language.** What happened, what it means, what to do next, and a copyable reference id. No stack traces, no bare codes.
7. **Flexibility is visible, not buried.** "Customise" affordances are discoverable in context (columns, fields, statuses, dashboard) rather than hidden in a settings maze.

### 6.2 Tokens

- **Colour:** OKLCH ramps for neutral, brand (a deep indigo-teal that reads premium and prints well), success, warning, danger, info, plus chart series. Semantic aliases only in components (`--bg`, `--surface`, `--surface-raised`, `--border`, `--border-strong`, `--text`, `--text-muted`, `--accent`, `--danger`…), so themes swap without touching a component.
- **Light and dark are equal citizens**, both contrast-checked (AA body text, AAA where cheap; AA for large text and UI boundaries).
- **Type:** Inter variable for UI; money uses tabular figures; scale 12/13/14/16/20/24/32/40 with tight leading at large sizes; a Noto Sans fallback registered now for future non-Latin scripts.
- **Spacing:** 4 px base — 0,1,2,3,4,6,8,10,12,16,20,24.
- **Radius:** 6 / 10 / 14 / 999 (inputs 10, buttons 10, cards 14, pills 999).
- **Shadow:** three very low-opacity levels, plus a hairline border as the main separator (shadows alone look cheap on Android).
- **Motion:** 120 / 160 / 200 ms; `standard`, `enter`, `exit` easings; nothing over 200 ms in product UI.
- **Layout:** **logical properties only** — `padding-inline-start`, `margin-inline-end`, `inset-inline`, `text-align: start` — enforced by an ESLint rule and a CI grep gate. This is the no-rework guarantee for future RTL languages.
- **Breakpoints:** 390 / 820 / 1024 / 1440. Phones from 360 to 430 share the 390 layout. Tables become cards below 820; the invoice form becomes two-pane above 1024.

### 6.3 Component inventory for the prototype

Button, icon button, input, money input, quantity stepper, select, combobox (searchable + quick-add), date picker, checkbox, switch, radio, segmented control, tabs, card, stat card, data table (sortable, sticky header, column chooser, bulk select, row actions), list row, badge/status pill, avatar, tooltip, popover, sheet (mobile), dialog, drawer (desktop), toast with undo, inline banner, skeleton, empty state, pagination, chart wrapper (bar/line/area/donut with tooltip and legend), progress meter, command palette, breadcrumb, page header with actions, filter bar with saved views, stepper, dropzone, signature pad.

### 6.4 The eight prototype screens (definition of "done")

**1. Dashboard.** Greeting, business switcher, "needs attention" strip (overdue receivables, low stock, unpaid invoices, trial ending), four KPI cards (sales this month, receivables, payables, cash position) with sparkline and period comparison, sales vs expenses chart, top products, recent activity. Static widget grid with an "Edit layout" mode (drag/reorder/hide) to prove configurability.

**2. Invoice creation.** The three-action path: **New sale** → pick or quick-add customer (or Walk-in) → add product and **Save & send**. Inline line editing (qty stepper, price, discount, tax), sticky totals footer on phone, payment sheet with method chips and amount, "mark fully paid" default. Secondary: save draft, duplicate, preview PDF, share, print. Shows the empty, loading and error states.

**3. Customer ledger.** Customer header with balance and credit limit, phone actions (call, WhatsApp), ageing buckets (0–30/31–60/61–90/90+), running ledger (date, description, debit, credit, balance) with sticky balance column, **Receive payment** with allocation across invoices, reminder preview, export. Mobile: rows as cards with balance always visible.

**4. Inventory list.** Search + scan, saved-view filter bar ("Low stock", "Out of stock", "Expiring"), table with product, SKU/barcode, category, on hand, reorder level, cost, value, status pill; bulk actions (adjust, export, archive); row → detail sheet with movement history and mini chart.

**5. Report (P&L / sales summary).** Period presets, KPI row, comparison chart, breakdown table with drill-through, export Excel/PDF, an honest footnote about basis (cash vs accrual) and generated-at time. Also shows the report builder's first step (dataset → dimensions → measures) to make the flexibility claim visual.

**6. Onboarding wizard.** Five steps with a visible progress rail: business and country (currency and time zone auto-suggested), industry template cards, what they sell and their first product, optional first customer, sample data on/off. Step-level validation, "skip for now" on optional steps, and a finish screen that starts the 10-day trial and shows the first-run checklist. Phone: one question per screen with a sticky Continue; desktop: two panes with a live preview of the configured business.

**7. Pricing and checkout.** Public pricing page: plan comparison, monthly/yearly toggle with the saving shown, USD prices, "10-day free trial, no card", FAQ including "needs internet" and "read-only if you cancel". Checkout: order summary, tax shown by Paddle at checkout as merchant of record, card fields hosted by Paddle (never in our UI), success/pending states, and the "what happens after the trial" explainer.

**8. Admin panel — plans screen.** The vendor view: plan list with status, price matrix (monthly/yearly, USD), limits, entitlements, subscriber counts; edit as a new version with a diff panel, "sync to Paddle" step and a publish/rollback bar. Deliberately less decorative than the product UI, but the same tokens.

### 6.5 Prototype deliverables and gate

- A clickable Next.js prototype (mock data, no backend, no database) running locally and on a preview URL.
- A `/design` page that shows every token and component in both themes, so the system can be reviewed as a system, not only through screens.
- PNG screenshots: eight screens × 390/820/1440 × light/dark, plus the token sheet and a short motion note.
- Two brand directions inside the token system: name, colour, type and logo concept. Direction A ships; the comparison and the name check live in `docs/design-notes.md`.
- A one-page `docs/design-notes.md`: why this type scale, why this density, what changed at each breakpoint, and which public reference influenced each decision.
- **You approve or redirect. Then tokens and primitives freeze as v1 and feature work starts.** Design changes after approval stay inside the token system, which is why tokens come first.

### 6.6 Two brand directions

Offered because the founder has no name or visual identity yet. Both live inside the same tokens, so choosing one changes colour, type display treatment and the logo mark — never layout or component structure.

| | Direction A | Direction B |
|---|---|---|
| **Working name** | **Growza** (working name) | **Daftar** (ledger, notebook) |
| **Colour** | Deep indigo with a teal secondary; cool neutral greys; light and dark both feel "software" | Warm ink charcoal with a terracotta/amber accent; paper-warm neutrals; dark mode reads like a night ledger |
| **Type** | Inter throughout, tight tracking on large numbers, tabular figures | Inter for UI, a light serif for page titles and the marketing headline only |
| **Logo concept** | Two ledger rules forming a rising bar pair | A stitched-spine ledger block whose negative space forms a "D" |
| **Feels like** | Stripe/Linear: precise, calm, modern | Mercury/Notion: warm, trustworthy, quietly distinctive |
| **Risk** | Familiar — easy to look like every other SaaS | A serif in a bookkeeping product must stay restrained or it reads like a blog |

Only Direction A ships; Direction B is recorded in `docs/design-notes.md` as the fallback. The choice is frozen as an ADR before Phase 1 theming.

---

## 7. Currency, global tax, USD billing, and price sync

### 7.1 Per-business currency and locale

Each business stores: `base_currency`, `country`, `time_zone`, `locale`, `date_format`, `number_format`, `fiscal_year_start`, `tax_registration_label` + `tax_registration_number` (free text with per-country presets such as VAT/GST/NTN/TRN), `prices_include_tax` default, `invoice_number_format`, `week_start`.

- All money in a business is in its **base currency**. Phase 1 is single-currency per business; the currency is chosen at onboarding and can only be changed while the business has no posted transactions (then it is an explicit, audited migration or a new business — A5).
- Phase 3 adds **documents in a foreign currency** with an exchange-rate snapshot and realized FX gain/loss, because importers/exporters need it and because doing it later without corrupting history is much harder. It stays out of Phase 1 to protect the money core.
- Dates display in the business time zone; date-only documents never shift. "Today" is computed server-side from the business time zone, not the browser's.
- Number and date formatting uses `Intl` with the business's locale, and the raw values are always stored unformatted.

### 7.2 Tax that works in any country without code changes

Data model: `tax_rates` (name, `rate_bp` integer basis points, `is_inclusive`, `is_compound`, `country`, `is_active`, optional `reporting_code`), `tax_rate_components` (ordered components for multi-part taxes like CGST+SGST or VAT+city tax), `tax_groups` (a named set of rates applied together), `tax_periods` (start, end, status).

- **Multiple rates**, inclusive or exclusive, per product (with a business default and a per-line override).
- **Compound taxes** are supported in order (component 2 applies to base + component 1), which covers the cases where tax-on-tax is legally required.
- **Tax snapshot on every line**: rate id, `rate_bp`, base, amount, inclusive flag — so editing a rate later never changes a past invoice or a filed period.
- **Tax summary** by rate, period and direction (output on sales, input on purchases), with exempt/zero-rated buckets and a filing-period export. Reports state plainly that they are records and summaries, **not tax advice or a filing**.
- Country-specific rules (which rates exist, their names, rounding conventions, whether prices usually include tax) are **template data per country**, not branches in code. A new country is a data entry, not a release.
- The business can define its own rates with any name and any rate (e.g. 7.5%, 8.25%, 18%), so unusual jurisdictions work.
- **E-invoicing mandates are out of scope** (A6): no clearance, no Peppol or ZATCA integration. §7.7 records the current rules, what the product does and what the business must do outside it.

### 7.3 Paddle approval checklist — the first billing task

**Do this in week 0, before a line of billing code.** Paddle reviews the seller and the website, not the codebase; a rejection or a two-week delay moves the launch date more than any technical decision in this plan. Apply with the marketing site live, then build billing against the sandbox while you wait.

**Seller review package**

| # | Item | Notes |
|---|---|---|
| 1 | **Live site on a real domain** | Home, product explanation, pricing, contact. No "coming soon" page, no placeholder legal text, no broken links. A static site on Vercel is enough. |
| 2 | **Pricing page in USD** | Plan names, monthly and annual prices, what each includes, trial terms. It must match the Paddle catalog exactly — reviewers compare them. |
| 3 | **Terms of service** | Subscription auto-renews until cancelled; trial converts to paid; cancellation and refund policy; acceptable use; data ownership and export; limitation of liability; governing law; the seller's legal name and address. |
| 4 | **Privacy policy** | What you collect, why, sub-processors (Vercel, Neon, Cloudflare, Resend, Sentry, Paddle), cookies, retention, deletion, international transfers, contact address. |
| 5 | **Refund and cancellation policy** | Its own page, human-readable, linked in the footer and at checkout. For example: "14-day money-back on the first payment; cancel any time and keep read-only access to your data." Paddle requires a stated policy, not a perfect one. |
| 6 | **Seller verification** | Government ID (passport), proof of address, business registration if you have one (sole proprietor is acceptable), expected monthly volume, product description, payout account. Name and address must match the bank/Payoneer account. |
| 7 | **A demo the reviewer can use** | Sandbox/demo login or a three-minute screen recording: onboarding → invoice → payment → report. Reviewers reject products they cannot see working. |
| 8 | **Support channel on your domain** | `support@yourdomain.com` (not Gmail), monitored, with an FAQ/help page and a stated response window. |
| 9 | **Tax identity** | Paddle is the merchant of record and remits sales tax/VAT; it still collects your tax ID where required. Have your NTN ready. |
| 10 | **Consistent identity** | The same name on the site footer, terms, Paddle account and payout account. Mismatches are the most common cause of delay. |

**Sequence:** submit in week 0 → typically 3–10 business days → answer questions the same day → integrate against the sandbox in parallel → go live only after approval. Never take a real payment outside Paddle before approval.

**Payoneer prerequisites.** A verified Payoneer account in the same legal name as the Paddle seller, USD receiving enabled, "receive payments from companies" allowed, address proof and a bank statement ready, and the account not dormant. Add Payoneer as the payout method after Paddle approval; keep a USD bank wire as the backup route.

**Card prerequisites (for paying vendors).** Two independent cards that work for international recurring charges — a Payoneer card plus a bank card with online/international transactions and 3-D Secure enabled. Test each with a small real charge before launch, keep a USD limit above two months of infrastructure, turn on vendor billing alerts, and prefer prepaid credits where offered (Vercel, Fly). Pakistani debit cards frequently fail recurring international charges; assume one will fail and have the second ready.

**Definition of "billing ready":** sandbox checkout → webhook → entitlement → read-only on expiry, proven end to end; one live $1 test product bought and refunded; a failed-payment dunning path observed; the pricing page and the Paddle catalog matching field for field.

### 7.4 USD billing and why Paddle

- Plan prices are stored in **USD cents** and charged in USD. The tenant's trading currency never touches subscription billing.
- **Paddle is the merchant of record**: Paddle is the seller of record to the customer, calculates and remits VAT/GST/sales tax worldwide, issues the invoice, handles chargebacks and buyer support. We receive a single payout and never register for VAT in 100 countries.
- **Why not the alternatives (checked 1 December 2026):**
  - **Lemon Squeezy is not an option.** It closed to new sign-ups on **16 November 2026** and will stop processing payments on **31 March 2027**. Building on it now would mean migrating inside a year.
  - **Stripe / Stripe Managed Payments:** Stripe does not support Pakistan-based businesses (Managed Payments has a limited business-location list that excludes Pakistan). A foreign entity is a later option, not a launch plan.
  - **Polar:** merchant of record, but payouts run through Stripe Connect Express; availability and approval for a Pakistan-based seller are less certain than Paddle's published list. Keep as a tested fallback, not the primary.
  - **Dodo Payments:** Pakistan is not on its ID-issuing country list, so it is not available to you as a seller.
  - **Creem / Freemius:** list Pakistan, but with bank-partner restrictions or pricing aimed at a different product shape (Freemius is plugin/WordPress-oriented at 3.8% + 50¢). Worth a quote, not the default.
  - **Payoneer / Wise direct card processing:** not a merchant of record; you would own global tax compliance. Rejected.
  - **2Checkout/Verifone:** accepts Pakistani merchants, but higher friction, weaker subscription tooling and a worse buyer experience.
- **Paddle facts to plan around (published terms, December 2026):** **5% + $0.50 per checkout transaction**; no monthly or setup fee; subscriptions included; invoice paid by bank transfer 3.5%; currency conversion margin outside the headline rate (roughly 2% for USD/EUR/GBP, more for other currencies); payouts **monthly** (balance above your threshold, minimum $100, converted on the 1st and sent by the 15th) by **wire or Payoneer**, with a $15 SWIFT fee in some cases; Pakistan is **not** on Paddle's unsupported-country list, but every seller is reviewed.
- **What this means for pricing:** on a $19 monthly plan, 5% + $0.50 is **$1.45 (7.6%)**; on a $9 plan it is **$0.95 (10.6%)**; on a $190 annual plan it is **$10.00 (5.3%)**. So: keep the entry plan at or above ~$12, push annual plans hard, and never price below $8 without checking the effective rate.
- **Payout practicalities for a Pakistan-based founder:** complete Paddle's business verification before launch (website with pricing, terms, privacy and refund policy; a describable software product; a real support address). Keep a verified **Payoneer** account as the payout route and a USD wire as backup. Expect the first payout after the first full monthly cycle, so hold 2–3 months of vendor costs in reserve. Vendor cards: a Payoneer card or a bank-issued international card with online transactions enabled; keep **two** independent cards on file for Vercel/Neon/Fly, and prefer prepaid credits where offered. This is operational advice, not tax advice — have a Pakistani accountant confirm how foreign-remitted SaaS income is treated for you.

### 7.5 Plans, entitlements and keeping prices in sync with Paddle

**The rule: our database is the product's source of truth for *entitlements*; Paddle is the source of truth for *money collected*.** They are reconciled, never assumed equal.

Catalog model:

- `plans` (code, name, status draft/active/retired, description, sort).
- `plan_versions` — **immutable**: limits (`max_users`, `max_invoices_per_month`, `max_products`, `max_storage_mb`, `max_businesses`, `max_accountant_seats`), entitlement set (module + feature keys), trial length, notes. A plan edit creates a new version; the old version stays referenced by existing subscribers.
- `plan_prices` (plan_version_id, interval month/year, amount_minor USD, `paddle_price_id`, `paddle_product_id`, status active/archived).
- `entitlements` is a derived, cached projection of the subscribed `plan_version` (never hand-edited), so "which modules does this business have" is one lookup.
- `grandfather_rules` (plan_id, applies_to: all existing subscribers / a cohort / a specific list, keep_until: date or "until cancellation", migrate_on_renewal: bool).

Publishing a price change, step by step (this is the admin panel flow in §8.3):

1. Admin edits the plan → a **draft plan version** with a diff preview and the number of affected businesses.
2. "Sync to Paddle" creates or reuses a Paddle **product** for the plan and creates a new Paddle **price** for each interval. Paddle prices are immutable, which is exactly why a change means a *new* price id — never an in-place edit.
3. We store the returned `paddle_price_id` on the draft. Until this step succeeds, the draft cannot be published.
4. Publish: the draft becomes the active version, the old prices are archived in Paddle (`status: archived`) and locally, and the settings version is recorded.
5. **Existing subscribers keep their old price id** — Paddle subscriptions point at the price they were created with, so grandfathering is free and correct. Optional migration on renewal uses Paddle's subscription update with proration.
6. A nightly **catalog reconciliation job** lists Paddle products/prices and compares them to `plan_prices`. Any mismatch (a price edited directly in Paddle, an archived price still active locally, a missing product) raises an alert and appears in the admin panel's "drift" queue. The admin panel visibly refuses to let a local price exist without a Paddle id.
7. `coupons` are mirrored to Paddle **discounts** (`paddle_discount_id`), with the same drift check. Local coupon codes are never trusted for pricing; Paddle applies the discount and the webhook tells us the result.
8. Webhooks (`subscription.created/updated/canceled/past_due`, `transaction.completed`, `adjustment.created`, `subscription.payment_failed`) are stored raw in `billing_events` (unique by `event_id`) and processed idempotently. **Access is granted only from a processed webhook**, never from a browser redirect or a client-side "success".

### 7.6 Trial, subscription and read-only state machine

```
signup → onboarding completed ──► trialing (10 days, full features, no card)
                                     │
              ┌──────────────────────┼─────────────────────────┐
              ▼                      ▼                         ▼
        subscribe (checkout)     trial expires            cancel during trial
              │                      │                         │
              ▼                      ▼                         ▼
           active ──► past_due ──► read_only ◄────────────── read_only
              │            │            │
        cancel/resume   payment ok     subscribe again → active
              ▼            ▼
         read_only      active
```

- **Trial starts at onboarding completion** (`trial_started_at`), 10 days, full features, no card. Reminders: in-app banner from day 6, email on days 6, 8 and 9 (and day 10 "your data is safe, here is how to subscribe"), all localised to the business time zone and all template-driven (editable in the admin panel).
- **Read-only** means: login, view, search, print, export, pay — and nothing that writes. Enforced in `withAuth` (`writable = false` → write permission denied with a friendly upgrade payload), not by hiding buttons. Background writes (scheduled reports, recurring invoices) pause. Nothing is deleted, ever, for non-payment.
- After 90 days read-only, a further "dormant" state keeps login + export and reduces email to monthly. Deletion only on explicit owner request (§11.6).
- **Limits** are soft at the boundary: hitting `max_invoices_per_month` warns from 80% and never blocks viewing, exporting or paying; hard block only on the next write, with a 10% grace band. `usage_counters` are incremented in the same transaction as the write and reconciled nightly against source tables, so a counter bug cannot silently over- or under-bill.

### 7.7 Invoice content, numbering and e-invoicing — research for Phase 1c

**Checked:** 10 December 2026, from the pages listed at the end of this section.
This section guides Phase 1c (invoices, credit notes, PDF). It is research, not
legal advice. It does not claim that the product is compliant in any country.

#### 7.7.1 United Arab Emirates

- **Full tax invoice contents** (Cabinet Decision 52/2017, art. 59(1)): the words
  "Tax Invoice"; supplier name, address and TRN; recipient name, address and
  TRN when the recipient is registered; a sequential invoice number or one that
  identifies the invoice and its place in a series; issue date; date of supply
  when different; description of the goods or services; per line the unit price,
  quantity or volume, tax rate and amount payable; any discount; the gross
  amount in AED; the VAT amount in AED and the exchange rate when another
  currency is used; and a reverse-charge statement where it applies.
- **Simplified tax invoice** (art. 59(2)): the words "Tax Invoice"; supplier
  name, address and TRN; issue date; description; total and VAT in AED. It is
  allowed when the buyer is not registered, or is registered and the value is
  at most AED 10,000.
- **Numbering:** the number must be sequential, or must identify the invoice and
  its order in an invoice series. There is no rule that the numbers form one
  gapless national sequence.
- **Credit note** (art. 60): the words "Tax Credit Note", supplier details, the
  buyer's details when registered, the issue date, the original value, the
  correct value, the difference and the VAT on the difference, a short reason,
  and enough detail to identify the supply. Issue it within 14 days of the
  adjustment event (VAT Law art. 61–62).
- **Timing:** a full tax invoice is normally issued within 14 days of the date of
  supply (VAT Law art. 67).
- **Retention:** 5 years after the tax period, and 15 years for records about
  real property (VAT Executive Regulation art. 71; Cabinet Resolution 74/2023).
- **Language:** the invoice rules do not name Arabic. Documents given to the FTA
  must be in Arabic, and some Emirates ask for Arabic invoices. The FTA can
  require a translation.
- **E-invoicing:** Ministerial Decisions 243 and 244 of 2025 set a five-corner,
  Peppol-based model for in-scope B2B and B2G supplies. Pilot from 1 July 2026.
  Implementation: revenue of AED 50 million or more by 1 January 2027; below
  that by 1 July 2027; government entities by 1 October 2027. B2C is excluded
  until a later decision. **No QR code rule for ordinary VAT invoices was
  found.**
- **Penalties:** AED 2,500 per case for no tax invoice or no credit note;
  AED 10,000 for the first record-keeping failure.

#### 7.7.2 Saudi Arabia (ZATCA, Fatoora)

- **Phase 1 (generation)** has applied to resident VAT taxpayers since
  4 December 2021. Standard invoices must carry the buyer's VAT number when the
  buyer is registered; **simplified invoices must carry a QR code**.
- **QR code:** base64 of Tag-Length-Value fields — seller name, seller VAT
  number, timestamp, invoice total with VAT, VAT total (tags 1–5, from
  4 December 2021). Phase 2 adds tags 6–9 (hash, signature, public key, stamp).
- **Language:** invoices must be in Arabic. Other languages may appear as well.
- **Numbering:** one sequence per solution unit, and the counter must not be
  reset. A separate sequence per branch is allowed if each is clear.
- **Credit and debit notes** must reference the original invoice and state the
  reason.
- **Retention:** 6 years from the end of the tax period (11 and 15 years for
  movable and immovable capital assets).
- **Phase 2 (integration):** 25 waves announced by July 2026. Wave 24 (revenue
  above SAR 375,000) integrates by 30 June 2026; wave 25 (above SAR 187,500)
  by 1 February 2027. Nearly every VAT-registered business is covered, but ZATCA
  has not said that coverage is complete.
- **Phase 2 format:** UBL XML, or PDF/A-3 with the XML inside; SHA-256 hash chain;
  cryptographic stamp; standard invoices are cleared before sending, simplified
  invoices are reported within 24 hours. **No 6-hour rule was found.**
- **Penalties:** for example SAR 10,000 to 50,000 for not integrating, and
  SAR 1,000 and up for a missing QR code or a missing mandatory field.

#### 7.7.3 Other common regimes, in one table

| Market | Mandatory fields | Numbering | Credit note | Retention | E-invoicing |
| --- | --- | --- | --- | --- | --- |
| EU (VAT Directive art. 226) | Issue date, supplier and customer details, VAT ids where needed, quantity and description, unit price, discounts, rate and VAT amount, per-rate breakdown, reverse-charge or exemption wording | One or more series, unique number | Any document that amends and refers to the original invoice (art. 219) | Each member state: 4–10 years, mostly 5–7 | ViDA adopted March 2025: domestic mandates allowed from April 2025, EU digital reporting from 1 July 2030. Germany must receive from 2025 and issue from 2027. France: receive from September 2026, issue by size from September 2026 and September 2027. Italy: SDI since 2019. Spain: VeriFactu postponed to before 6 October 2028 |
| UK (VAT Regulations 1995, reg. 14) | Sequential number, tax point, supplier details and VAT number, customer details, description, quantity, rate, amount before VAT, VAT in sterling | One or more series | reg. 15C: own number, original invoice reference, decrease and VAT, within 14 days | 6 years | Making Tax Digital since April 2022; no B2B e-invoicing mandate |
| India (CGST Rule 46) | GSTIN, consecutive serial, date, recipient, HSN/SAC, description, quantity, taxable value, rate, tax, place of supply, reverse-charge flag, IRN QR where e-invoicing applies | Up to 16 characters, unique for the financial year | Rule 53(1A): own serial, original invoice, tax credited; section 34: by 30 November after the year | 72 months (6 years) | e-invoice with IRN for turnover above ₹5 crore since 1 August 2023 |
| Pakistan (Sales Tax Act s.23) | Serial number, supplier and recipient details and registration numbers, date, description, quantity, value before tax, tax, value with tax | Serial number; a verifiable FBR number is being introduced | Debit and credit notes, now electronic | 6 years | FBR e-invoicing and POS integration from 2025; all registered persons by SRO 1413(I)/2025 |
| US | No federal rule. Some states want the permit number and the tax shown separately | Commercial practice | Commercial practice | State law | No federal or state mandate found |

#### 7.7.4 What the MVP (Phase 1c) supports

- Draft and final invoices with **gapless, per-business sequential numbers** from
  the business's own number format, allocated in the same transaction as the
  finalization.
- The fields a full tax invoice needs: supplier name, address and tax number;
  buyer name, address and tax number; issue date; due date; per-line unit price,
  quantity, tax rate and amount; discounts; VAT per rate; totals in the business
  currency.
- **Multiple tax rates, inclusive or exclusive**, with the tax name and rate
  copied onto each line.
- Credit notes with their **own sequence**, a link to the invoice and a reason.
- **A QR placeholder slot on the PDF**, filled only when a country profile says
  it is required. The first profile is Saudi Arabia (TLV tags 1–5).
- Retention is by keeping every finalized document and its PDF, with no edit and
  no delete. There is no retention timer or purge.
- An audit trail and a public link that the owner can revoke.

#### 7.7.5 What the MVP does NOT support — say this, do not imply it

- **No clearance, no reporting and no network integration.** No ZATCA CSID, no
  UBL XML, no Peppol, no SDI, no IRN, no hash chain and no cryptographic stamp.
  A document from this product is **not** a Phase 2 Saudi e-invoice and **not** a
  UAE e-invoice under Decision 244/2025.
- **No UAE five-corner model** and no ASP. No B2G support.
- **No Arabic invoice text.** The Saudi QR is the only Arabic-capable part
  planned, and only if the owner fills it in.
- **No VAT return, no filing and no FTA or ZATCA submission.** The tax summary
  is a record, not a return.
- **No zero-rating or exemption codes, no reverse-charge statement, no
  compound tax.** These are Phase 3.
- **No automatic exchange rate.** Phase 1 is one currency per business.
- **No legal proof of identity of the buyer.** Nothing checks a TRN or VAT number.

#### 7.7.6 What a business must do outside this product

1. Register for VAT or sales tax and put the correct number in the business
   profile. The product prints what it is given.
2. Check that its invoices carry every field its tax authority requires, and use
   the tax rates its accountant approved.
3. Join an accredited e-invoicing provider (an ASP in the UAE, a ZATCA-compliant
   solution in Saudi Arabia) and send the real e-invoices through it.
4. Keep the records for the period its law requires. This product keeps them,
   but the business must export and store them if it leaves, and must produce
   them on request.
5. File the returns and pay the tax. A person or an accountant does this.
6. Add Arabic text where local law requires it.

#### 7.7.7 What I could not verify

- Any change to the UAE dates after Decision 244/2025, and whether a QR code
  becomes mandatory for ordinary UAE invoices. No official text was found.
- ZATCA wave 6 and 11 dates are quoted from ZATCA pages through EY and PwC,
  because the ZATCA news pages were not fetched. Wave 23 has an Arabic page
  only.
- Whether ZATCA now covers every VAT-registered business. No announcement says
  so, and no wave 26 exists.
- The exact EU retention period per member state, and the Spanish RD 238/2026
  B2B calendar.
- The Pakistani notification date for the new FBR invoice number.
- US state invoice rules: no 50-state survey was done.

#### 7.7.8 Sources

- UAE: [Cabinet Decision 52/2017, art. 59–60](https://uaelegislation.gov.ae/en/legislations/1226),
  [VAT Law art. 61–69](https://uaelegislation.gov.ae/en/legislations/1227),
  [MoF Decision 244/2025](https://mof.gov.ae/wp-content/uploads/2025/10/Ministerial-Decision-No.-244-of-2025-on-the-Implementation-of-the-Electronic-Invoicing-System.pdf),
  [FTA e-invoicing page](https://tax.gov.ae/en/taxes/Vat/uae.einvoicing.aspx),
  [Cabinet Resolution 40/2017 penalties](https://uaelegislation.gov.ae/en/legislations/1232).
- Saudi Arabia: [Phase 1 preparation](https://zatca.gov.sa/en/E-Invoicing/PreparingYourBusiness/Phase1/Pages/How-to-prepare.aspx),
  [roll-out phases](https://zatca.gov.sa/en/E-Invoicing/Introduction/Pages/roll-out-phases.aspx),
  [wave 25](https://zatca.gov.sa/en/MediaCenter/News/Pages/Wave25-E-invoicing.aspx),
  [security features standard](https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_Security_Features_Implementation_Standards_vF.pdf),
  [tax invoicing guideline](https://zatca.gov.sa/en/HelpCenter/guidelines/Documents/Guideline-for-Tax-Invoicing-and-Records-under-VAT-Provisions.pdf).
- EU: [VAT Directive 2006/112/EC](https://eur-lex.europa.eu/eli/dir/2006/112/2025-04-14/eng),
  [ViDA](https://taxation-customs.ec.europa.eu/taxation/vat/vat-digital-age-vida_en),
  [Germany BMF FAQ](https://www.bundesfinanzministerium.de/Content/DE/FAQ/e-rechnung.html),
  [France e-invoicing](https://www.impots.gouv.fr/actualite/facturation-electronique),
  [Spain AEAT note](https://sede.agenciatributaria.gob.es/Sede/en_gb/iva/sistemas-informaticos-facturacion-verifactu/nota-informativa-ampliacion-plazo-adaptacion-facturacion.html).
- UK: [VAT Regulations 1995 reg. 14, 15C, 16A](https://www.legislation.gov.uk/uksi/1995/2518/regulation/14),
  [VAT Notice 700/21](https://www.gov.uk/government/publications/vat-notice-70021-keeping-vat-records).
- India: [CGST Rule 46](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/rules/cgst_rules/active/chapter6/rule46_v1.00.html),
  [Rule 53](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/rules/cgst_rules/active/chapter6/rule53_v1.00.html),
  [e-invoice portal](https://einvoice.gst.gov.in/faqs).
- Pakistan: [Sales Tax Act 1990 to 30 June 2026](https://download1.fbr.gov.pk/Docs/20267171373418951SalesTaxAct1990updatedupto30.06.2026.pdf),
  [SRO 1413(I)/2025](https://download1.fbr.gov.pk/Docs/2026331133557466STGO01of2026.pdf).
- US: [CDTFA Publication 73](https://cdtfa.ca.gov/formspubs/pub73.pdf),
  [Streamlined Sales Tax remote-seller guidance](https://www.streamlinedsalestax.org/for-businesses/remote-seller-faqs/remote-seller-state-guidance).

---

## 8. The vendor admin panel (separate app, only for you)

### 8.1 Shape

- **A separate application**: `apps/admin`, separate deployment, separate domain (`admin.<yourdomain>`), separate environment variables and secrets, separate database role. It is not a route inside the product app, and it does not share the product's session cookie or signing key.
- Its own login, its own sessions, **mandatory 2FA for every admin user**, its own rate limits, and a strict audit log of every read of tenant data and every write.
- Deliberately plainer visually than the product (density and safety over delight), but the same tokens so it still looks like one company.
- **No signup. No self-service password reset by email link alone.** Accounts are created by the owner; recovery is via recovery codes plus owner approval.

### 8.2 Security model

| Control | Design |
|---|---|
| Identity | `admin_users` separate from `users`; invite-only; email + password (Argon2id) + **TOTP required at login, every login** (no "remember this device"); WebAuthn as a later upgrade |
| Sessions | DB-backed, 8-hour absolute / 30-minute idle, `__Host-admin_session` cookie scoped to the admin host, separate signing key, revocable per device; one active session per admin at a time, with a warning |
| Roles | `owner` (you: everything), `support` (business lookups, trial extension, impersonation with consent, no plan publishing, no deletion, no exports of full data), `finance` (subscriptions, refunds, credit notes, revenue reports; no tenant content access), `viewer` (read-only dashboards). Roles are rows with explicit permission strings; a permission matrix test covers the admin app too |
| Network | Cloudflare in front; optional IP allowlist or Cloudflare Access for the owner role; no admin host indexed; `no-store` on every response |
| Destructive actions | Publish plan, delete business, refund, change subscription, revoke admin: require a typed confirmation, a reason, and (for irreversible actions) a second admin or a 10-second undo window |
| Rate limits | Login 5/min; global publishes 10/hour; exports 10/hour per admin; impersonation sessions 10/hour |
| Alerting | Every admin login, every impersonation, every plan publish and every deletion emails you and writes a `security_events` row; a daily digest summarises the day |
| Dependency & supply chain | Admin app has its **own** lockfile and dependency policy; no product-app package can pull admin code; admin deploy requires a signed build from the protected branch |

### 8.3 What the panel can do

**Plans and pricing.** Create/edit/retire plans; USD monthly and yearly prices; trial length; limits (users, invoices, products, storage, businesses, accountant seats); module/feature entitlements; coupons and discounts (mirrored to Paddle); grandfathering rules. Publishing requires the Paddle sync step of §7.5 and is versioned with diff + rollback.

**Feature flags and global settings.** Global on/off per module, per-business overrides, staged rollout (percentage or allowlist), maintenance mode with a message and a scheduled window, announcements and banners (with start/end and audience), default industry and invoice templates, allowed countries and currencies, email templates, and the help content. Every one of these is a versioned settings document (§5.9) with preview → publish → rollback. "Blast radius" is shown before publishing: which businesses, how many, and which are on grandfathered plans.

**Businesses.** Search and list (name, country, currency, plan, status, trial days left, users, invoice count this month, storage, last activity, error rate). Detail view: subscription, usage, recent audit events, billing events, support notes. Actions: extend trial (days + reason), change plan (with proration preview), suspend/restore, record a manual credit, refund via Paddle (or a credit note where a refund is not possible), start a data export, start a deletion request with the 30-day grace, resend verification, unlock account. Every action is an explicit typed command with a reason; there is no free-text SQL and no generic "edit row".

**Support.** "View as this business" impersonation (§8.5) only when the owner's consent flag is on; a full log of every impersonation and admin action visible to the owner; a support inbox of tenant-initiated requests; a way to reproduce a tenant's view safely without exports.

**Money and health.** MRR/ARR, active subscriptions by plan, trial→paid conversion by signup cohort, logo and revenue churn, failed payments and dunning queue, revenue by country (from Paddle payouts/transactions), signups and activation funnel (signup → onboarding complete → first invoice), error rate, job queue depth and failures, backup status, uptime. These read from a `metrics` schema refreshed by jobs (materialised views), never from live heavy scans of tenant tables.

**Admin roles.** Owner plus limited support and finance roles at launch; every new admin is invited by the owner, with 2FA enrolled before first use.

### 8.4 Data access without accidentally bypassing tenant isolation

This is the part that most admin panels get wrong. Rules:

1. The admin app connects as **`admin_app`**, a role with **no `BYPASSRLS`**, no ownership of tenant tables, `SELECT` only on admin views and metric views, and `EXECUTE` on a small set of `SECURITY DEFINER` functions.
2. Tenant detail is reached **only** through those functions, e.g. `admin_get_business_summary(admin_id, business_id, reason, ticket_ref)`. Each function: checks the admin's permission and role, **writes an `admin_access_log` row in the same transaction**, and only then returns data. No log row, no data.
3. Sensitive tenant content (customer lists, invoice lines) is not exposed through a generic endpoint. It is returned only by purpose-built, paginated, field-limited functions for a named support task, and the response is watermarked in the UI with the admin's email.
4. **No admin endpoint performs ad-hoc writes on tenant financial tables.** Support actions are typed RPCs (`admin.extend_trial`, `admin.change_plan`, `admin.suspend_business`, `admin.issue_credit`, `admin.start_export`, `admin.request_deletion`), each with validated inputs, a required reason, an audit row and the same money/ledger rules as the product (a credit is a journal entry with a source, a refund is a Paddle adjustment plus a linked record).
5. The **product's** RLS policies have no "admin bypass" branch. There is no `OR current_setting('app.is_admin')` anywhere, because that one line is how tenant isolation dies. Admin reads are a separate, narrow, audited surface.
6. **Break-glass** (a role that can bypass RLS) exists only as a documented last resort: credentials in a sealed vault, not held by any day-to-day account, use triggers an immediate alert and requires a written incident note within 24 hours. Quarterly review confirms it was not used.
7. Tests: an integration test asserts that `admin_app` **cannot** select from tenant tables directly, that every admin RPC writes an access log row, that support role calls to finance-only RPCs fail, and that a business id belonging to a deleted tenant returns nothing.

### 8.5 Impersonation ("view as this business")

- Owner consent is a per-business setting, default **off**, with an explanation of exactly what support can see.
- When on: a support admin requests a view, chooses a reason from a short list plus a note, and receives a **30-minute, read-only** impersonation grant (`impersonation_grants`), bound to that admin's session.
- The product shows a persistent, unmissable banner ("Support is viewing this business — read-only — ends in 23 min"), a distinct border treatment, and a "end session" control.
- Writes are impossible under impersonation: the token has no write permission and the service layer rejects writes from an impersonated context, independently of the UI.
- The owner is emailed at session start and end, and sees every impersonation in Settings → Security with who, when, why and duration.
- Exports under impersonation are blocked; PDFs and screens carry a watermark.
- Revoking consent immediately invalidates active grants.

### 8.6 Versioning and rollback (what "a bad change can be rolled back" means)

Every global document (plans, flags, announcements, templates, email templates, allowed countries, limits) is stored as an immutable **settings version** with a diff, an author, a reason and an affected-scope preview (§5.9). Publishing is atomic; rollback is a new version. Cached settings are keyed by version, so a rollback takes effect on the next request rather than waiting for a cache expiry. A "last known good" marker is set automatically after 24 hours without an incident, giving a one-click safe target. Plan publishes additionally archive the previous Paddle prices and keep their ids, so a rollback restores the old price ids for new subscribers without touching existing subscriptions.

---

## 9. Sales entry

### 9.1 The three-action path

Target: **New sale → customer (or Walk-in) → product + Save & send.** Everything else is a default.

- Defaults: today's date (business time zone), default location, tax rate from the product, business default payment method, "fully paid" preselected, last-used customer offered first, walk-in allowed with no customer record.
- Keyboard: `N` new sale, `/` focus search, `F2` payment sheet, `Ctrl/Cmd+Enter` save, `Esc` close sheet, `Ctrl/Cmd+K` command palette, `?` shortcut sheet. Every shortcut is discoverable, not folklore.
- Quick-add: create a customer, product or category inline from the combobox without losing the in-progress invoice; form state is preserved and restored.
- Money safety: live totals come from the **same domain functions** as the server; the server recomputes and is authoritative. If a price changed since the form opened, the user sees "price changed, review" rather than a silent save.
- Drafts are server-persisted (a dead battery or a phone call must not lose work) and clearly marked; drafts never post to the ledger.
- Duplicate for repeat orders; "save and new" for a run of similar invoices.
- After save: PDF preview, share, print, record payment, and a toast with **Undo** for non-financial mistakes (wrong customer on a draft), while a posted invoice gets **Void with reason** (a reversing entry), never an edit of history.

### 9.2 Barcode scanning

- **Phone camera:** `BarcodeDetector` where available (Android Chrome), `ZXing-wasm` in a worker as fallback. Permission is requested only when the user taps Scan. A scanned code fills the current empty line or appends a new one; an unknown code offers "create product with this barcode".
- **Keyboard-wedge scanner:** a global keydown listener detects the fast-burst + Enter pattern and routes the value into the focused search or the invoice line. It is just a keyboard — no pairing screen, no driver, no device management.
- **Labels:** browser print of an A4 sheet of labels (name, price, Code128 barcode as SVG) or a single label. No thermal printer support, and the help page says so.

### 9.3 Excel/CSV import

A four-step, resumable wizard:

1. **Upload** — drag/drop, max 5 MB / 5,000 rows, `.xlsx` or `.csv`; a downloadable template per import type (customers, suppliers, products, opening balances, historical invoices summary, expenses).
2. **Map** — auto-guess from headers, then per-column mapping with type (text, number, money, date, product, customer), a sample of parsed values, and explicit date-format and decimal-separator choices (real files use `dd/mm/yyyy`, `1,234.50`, and Arabic-Indic digits).
3. **Preview & fix** — the first 50 rows as they will be imported, with **per-row errors** (missing required field, unknown product, duplicate phone, invalid date, negative quantity), a downloadable error report, and a fix-and-re-upload loop. Duplicate strategy per import: skip / update / create anyway.
4. **Commit** — a job with progress, idempotent by import id and row hash, producing a summary (imported / skipped / failed with reasons) and a batch-rollback path (rows created by an import are linked by `import_id`; rollback is allowed only for rows untouched since import, behind a permission).

Historical sales import is deliberately conservative: it creates opening balances and summary transactions, not thousands of fake invoices with fake ledger dates. Honest books beat pretty back-fill.

### 9.4 PDF invoices

- Rendered server-side with `@react-pdf/renderer` from the business's template spec; fonts embedded; A4 plus an 80 mm receipt-style **PDF** (not thermal); QR with a verification link.
- Stored in R2 under `business/<id>/invoices/...`, served by short-lived signed URLs; an optional revocable public share link with a random token for customers who do not log in.
- Deterministic numbering; a re-render of the same invoice produces the same document; template changes never alter past PDFs (the rendered PDF is stored, and the template version id is recorded).
- Branding (logo, colours, footer, visible fields, custom-field block, signature) comes from the designer spec; the same spec renders the HTML print route.

### 9.5 WhatsApp and email sharing

- **WhatsApp at launch:** `wa.me/<phone>?text=<encoded message>` with business name, invoice number, amount, due date and a revocable link; plus a copyable plain-text version. No API cost, no approval process, works on any phone.
- **Email at launch:** send the invoice from the product via Resend, with the PDF attached and a reply-to set to the business's email; delivery status recorded; a copy kept on the invoice timeline.
- **Phase 4:** WhatsApp Cloud API templates for invoice delivery and payment reminders (requires a Meta business account, template approval and per-conversation pricing — a business decision, not a launch dependency).

### 9.6 Browser print

A dedicated print route per document (`/print/invoice/[id]`) with `@media print` CSS: A4, no app chrome, page-break rules for multi-page invoices, a black-on-white fallback for colour-heavy templates, and a Print button calling `window.print()`. This is the honest answer to "no thermal printing": any printer the OS supports, via the browser.

---

## 10. Hosting and monthly cost

### 10.1 Recommended shape

| Concern | Service | Why |
|---|---|---|
| App | **Vercel Pro** | Next.js native, global edge CDN, preview deploys, zero-ops. Pro is required for commercial use. |
| Database | **Neon Postgres** (Launch → Scale) | Branching (preview DBs, restore drills), PITR, scale-to-zero at low tiers, read replicas later. |
| Worker | **Fly.io** small machine(s) | pg-boss worker + scheduled jobs + backups; cheap, always-on, separate from request traffic. |
| CDN & files | **Cloudflare** (DNS, CDN, R2, Turnstile, WAF) | Global edge for static assets and PDFs, zero-egress object storage, bot protection on signup. |
| Email | **Resend** | Transactional email with good deliverability and a React template pipeline. |
| Errors / uptime | **Sentry** + **Better Stack** | Error and performance traces; uptime checks and a public status page. |
| Domain | **.com** + `admin.` subdomain | ~$12/year. |

**Global speed plan:** static assets and PDFs are served from Cloudflare's edge (R2 custom domain) with immutable caching; HTML is streamed from Vercel's edge network; the database is a **single primary** in the region closest to the largest early cohort (Frankfurt or Mumbai), with read replicas only when measurements justify them. Consequence, stated honestly: a user in Latin America hitting a Frankfurt database sees 150–250 ms per round trip. That is fine for a form-based app if we keep queries to a handful per request, avoid N+1, cache reference data, and run reports as jobs. What we will **not** do is pretend every region is fast before measuring it.

### 10.2 Cost at 10, 100 and 1,000 businesses

Assumptions: 70% of businesses active monthly; ~25 invoices/day per active business at 1,000; PDFs and receipts kept 24 months; ~20 emails per business per month; one shared worker at small scale, two at 1,000; single DB primary. These are planning estimates, not quotes.

| Line item | 10 businesses | 100 businesses | 1,000 businesses |
|---|---|---|---|
| Vercel Pro | $20 | $20 + ~$25 usage = **$45** | $20 + ~$180–320 usage = **$200–340** |
| Neon Postgres | $0–19 | **$19–45** | **$250–550** (Scale, 2–4 CU average, 100–250 GB) |
| Worker (Fly.io) | $0–5 | **$5–10** | **$15–35** (2 machines + volume) |
| Cloudflare R2 | ~$0 | **~$2** (30 GB) | **~$8–15** (350–500 GB, no egress) |
| Cloudflare (CDN/WAF/Turnstile) | $0 | $0–20 | $20–25 |
| Resend | $0 (3k free) | **$20** | **$35–90** |
| Sentry | $0 | **$0–26** | **$26–80** |
| Better Stack / status page | $0 | $0–29 | $29–50 |
| Domain, misc | $1 | $2 | $5 |
| **Infrastructure total** | **≈ $21–45** | **≈ $110–205** | **≈ $590–1,210** |
| Paddle fees | ~7–10% of revenue | ~6–9% | ~5–7% (annual-heavy) |

**Reality checks.** At 100 businesses on a $19 average plan, revenue is ~$1,900/mo and infrastructure is ~6–10% — workable. At 10 businesses it is ~$190/mo revenue against ~$30 of infrastructure plus payment fees: **it does not pay for itself**, and it is not supposed to. At 1,000 on a $19 average, revenue is ~$19,000/mo and infrastructure ~3–6%; the real cost at that scale is support, not servers. The two non-linear lines are database compute and Vercel usage — both are watched weekly, and both have a documented "what we do when it doubles" note in the runbook.

### 10.3 Card and payout realities for a Pakistan-based founder

- **Collecting:** Paddle is the merchant of record; customers pay by card/PayPal in Paddle's hosted checkout. You never touch card data, and you do not need a local payment gateway for subscriptions.
- **Getting paid:** Paddle pays monthly (balance ≥ $100 by default) by wire or **Payoneer**. Verify Payoneer early; keep a USD bank route as backup; budget for a $15 SWIFT fee in some corridors and for the payout arriving mid-month.
- **Paying vendors:** an internationally enabled card is required for Vercel, Neon, Fly, Resend, Sentry and Better Stack. Pakistani debit cards often fail on recurring international charges. Use a **Payoneer card or a bank-issued USD/international card** with online transactions enabled, keep **two** cards on file, enable billing alerts, and prefer prepaid credits where the vendor offers them (Vercel and Fly do). Hold 2–3 months of USD runway so an FX or card issue does not take the product offline.
- **Stripe:** not available to a Pakistan-based entity, which is precisely why a merchant of record is the right call rather than a compromise.
- **Later option:** a US LLC (Stripe Atlas/doola) unlocks Stripe and USD banking, but adds US filings, annual costs and compliance. Only when revenue justifies it; do not build the product around it.
- **Tax:** Paddle remits sales tax/VAT to customers' jurisdictions and issues you a payout statement. Your own income tax position in Pakistan is a separate question for a local accountant — this plan does not give tax advice.

### 10.4 Scaling notes (so 1,000 does not surprise us)

- Move reports and exports to the worker from day one; never block a request on a 50k-row aggregate.
- Add a **read replica** only when a measured p95 read latency or DB CPU justifies it, and route only report queries to it.
- Partition `audit_log`, `journal_lines` and `stock_movements` by month when any exceeds ~20M rows; keep hot indexes small.
- Per-business rate limits and statement timeouts protect neighbours; a heavy tenant is throttled, not allowed to slow everyone.
- Storage lifecycle: exports auto-delete after 30 days; invoice PDFs kept for the life of the business (they are the customer's records).

### 10.5 Selling from Pakistan: registration, tax and invoicing foreign customers

> **This is a checklist to take to a Pakistani chartered accountant, not tax advice.** Rules change with every Finance Act, and the provincial sales-tax treatment of IT services differs between Sindh, Punjab and the federal territory. Confirm every line before your first payout.

**Registration and banking**

- **NTN from FBR** as a sole proprietor is the minimum to invoice, bank business income and be paid by a foreign company. Register the business name if you trade under one.
- **A USD business bank account**, or a Payoneer receiving account linked to it, in the same legal name as the Paddle seller. Foreign remittances must arrive through banking channels to be declarable and to satisfy State Bank of Pakistan exporter rules.
- **PSEB registration** (Pakistan Software Export Board) is inexpensive and, depending on the current regime, can unlock concessional treatment for IT/IT-enabled services exports. Verify the current conditions before relying on it.
- **An SECP company** (Pvt Ltd) is not required to start. Consider it when you need liability separation, a foreign co-founder, or a US/UK entity later; it adds annual filings and audit costs.

**Tax treatment to confirm**

- **Export of services.** SaaS sold to customers outside Pakistan is generally treated as an export of services, outside domestic sales tax, provided the service is delivered and consumed abroad and payment is received through banking channels. Get the wording and the documentary evidence right.
- **Provincial sales tax on services.** Sindh and Punjab levy sales tax on many IT services but exempt exported services subject to conditions. Confirm how your registration province treats SaaS subscriptions and what evidence it requires.
- **Income tax.** Export receipts are taxable income under the normal regime, with withholding/minimum-tax mechanics that vary by year; PSEB-registered IT exporters have historically had a reduced rate on export proceeds. Confirm the current rate and whether it is final or minimum tax for you.
- **Foreign remittance evidence.** Keep Paddle payout statements, bank credit advices and, where available, proceeds-realisation certificates. These are what an audit asks for.
- **Invoicing foreign customers.** Under the merchant-of-record model **Paddle invoices the end customer**, so you do not raise a sales invoice for each subscription; you receive a payout statement from Paddle. For direct or enterprise deals, your own invoice should show your NTN, "software subscription services — exported from Pakistan", the USD amount and the period.
- **Local customers.** Charging a Pakistani business directly is a domestic service and may attract provincial sales tax and withholding. Do not mix it into the export flow.

**Operating discipline**

- One business bank account for all product revenue; no mixing with personal funds.
- Monthly bookkeeping from month one; reconcile to Paddle payouts every month even if the ledger is a spreadsheet at pilot scale.
- Set aside income tax as payouts arrive; do not spend the gross.
- Review the structure with the accountant once a year and before any change of entity, pricing model or country of operation.

---

## 11. Security and operations

### 11.1 Encryption and secrets

- TLS everywhere (HSTS, secure cookies), TLS required to the database; encryption at rest by Neon and R2.
- Application-level encryption (AES-GCM, key from the platform secret store) for the few fields that need it: TOTP secrets, bank account numbers, and any uploaded identity documents (which we avoid collecting at launch).
- Passwords Argon2id; reset/invite tokens hashed at rest and single-use; signed URLs ≤10 minutes; no PII in logs (structured logging with a redaction allowlist).
- Secrets only in platform stores (Vercel env, Fly secrets, admin app env), never in the repo; `.env.example` documents names only. Separate credentials per environment. Rotation on a schedule and on any suspicion.
- PII minimisation: for customers, name + phone are the only required fields; email and address optional.

### 11.2 Authorisation and input safety

- Every request: `withAuth` → session → context → `authorize(permission)` → Zod validation → service → transaction. No exceptions, including "read-only" endpoints and exports.
- All SQL parameterised through Drizzle; the only dynamic SQL is from code-owned whitelists (report datasets, sort columns) and is asserted, never user text.
- File uploads: MIME + magic-byte check, size cap, image re-encode (strips EXIF and polyglot payloads), served from a separate origin with `Content-Disposition: attachment`.
- XSS: React escaping, sanitised rich text only where needed, CSP with nonces and `frame-ancestors 'none'`.
- SSRF: no user-supplied URL is fetched server-side in v1 (logo upload is a file, not a URL fetch).
- Dependency hygiene: lockfile committed, `pnpm audit` and Dependabot in CI, no install scripts from unknown packages.

### 11.3 Rate limiting and abuse

Per IP, per user and per business: login/reset (§4.1); writes ~120/min/business; exports 5/hour/business; imports 3 concurrent; PDF batches queued with a cap; public share links 60/min/IP. Implemented at the edge (Cloudflare WAF + middleware) with counters in Postgres or a small Redis only if measurement demands it. Turnstile + email verification + disposable-domain checks on signup. Documented 429 body with a retry hint.

### 11.4 Backups and tested restore

- **Whole database:** Neon PITR (7–30 days by plan) + a nightly encrypted `pg_dump` to R2 (35-day retention, monthly archive).
- **Per business:** a nightly job exports each business's rows to compressed, encrypted NDJSON in R2 (`business/<id>/backups/YYYY-MM-DD/`) with a `manifest.json` (row counts, schema version, checksums). This powers both "download my data" and single-business restore.
- **Restore is a rehearsed procedure, not a hope:** restore a business bundle into a scratch Neon branch, run the §12 reconciliation invariants, compare row counts and totals to the manifest, then promote behind a maintenance flag. **Quarterly**, with timings recorded in `docs/runbooks/restore.md`. An untested backup is not a backup.
- Targets: RPO 5 minutes (PITR) / 24 hours (per-business bundle); RTO 4 hours for one business, 8 hours for the whole database.

### 11.5 Rate limits, monitoring and alerts

- Sentry for exceptions and slow transactions (p95 per route), with alert rules on error-rate spikes and new error types.
- Alerts that actually page you: DB CPU > 80% for 10 min, connection pool exhaustion, job queue depth > 500 or failures > 5 in 10 min, Paddle webhook failures, backup job failure, uptime check failure from two regions, 5xx rate > 2%, payment failure rate > 5%.
- A **public status page** (Better Stack) with component status: web app, database, jobs, PDFs/email, billing.
- Weekly review: top 10 errors, slowest queries, support themes, and the Paddle drift queue.

### 11.6 Data export, deletion, and privacy

- **Export anything at any time**, no support ticket: every module to Excel/CSV; "Download all my data" produces a ZIP of JSON/CSV per table, PDFs and a README describing columns and custom fields. Available in read-only and dormant states — that is a selling point, not a risk.
- **Deletion:** owner requests in Settings (typed confirmation + re-auth) → 30-day grace with the account disabled and data intact → hard-delete job removes rows across all tables, R2 objects, export bundles, and backups at the next rotation → deletion certificate emailed. The terms state plainly that we are not the customer's statutory record-keeper and recommend exporting first.
- **GDPR-style posture:** a DPA for tenants who are controllers, a sub-processor list (Vercel, Neon, Fly, Cloudflare, Resend, Sentry, Better Stack, Paddle) with links, SCCs for transfers, a privacy policy and cookie policy (essential cookies only; analytics opt-in), breach notification within 72 hours with a template, and a data-processing register. Data residency: one primary region, disclosed.
- **Terms and refund policy** published before Paddle review, because Paddle checks for them.

### 11.7 Outage behaviour (online-only means saying what happens)

| Failure | Behaviour |
|---|---|
| App or database down | Static incident page (served from Cloudflare, independent of the app), status page linked, no data loss because writes are transactional |
| Database slow | Requests time out loudly rather than half-post; a read-only banner appears; writes are refused with a retry message rather than silently failing |
| Worker down | Writes unaffected; exports, PDFs and emails queue and show "processing" — never a silent failure; alerts fire |
| Email provider down | Signup and login with a password still work; verification/reset are queued and retried, with a clear message if not sent within 2 minutes |
| Paddle down | Existing subscriptions unaffected; checkout shows "try again shortly" and keeps the trial/read-only rules intact; no access is granted from a redirect |
| R2 down | Invoice PDFs temporarily unavailable; invoices remain viewable as HTML from the database |
| Customer's internet down | Offline banner, form state preserved in memory until reconnect, **no offline writes** |
| Region/edge incident | Failover depends on the vendor; status page and email communicate honestly; nothing is promised that the architecture cannot deliver |

---

## 12. Quality plan

### 12.1 Test layers

| Layer | Tool | What it must prove |
|---|---|---|
| **Money unit tests** | Vitest | Parsing/formatting, 0/2/3-decimal currencies, half-up rounding, discount allocation, inclusive/exclusive tax, line totals, currency formatting per locale. **100% branch coverage on `packages/domain/money` and `tax`** — the only coverage gate. |
| **Property-based tests** | fast-check | Sum of lines equals total; allocation never loses or invents a minor unit; reversing a document nets to zero; tax-inclusive and exclusive agree on gross; random operation order gives identical totals. |
| **Ledger tests** | Vitest + real Postgres | Each business event posts the right accounts; reversals pair correctly; the §5.4 invariants hold after a seeded month of activity; triggers reject UPDATE/DELETE; a deferred constraint rejects unbalanced entries; a locked period rejects posting. |
| **Reconciliation tests** | Vitest + Postgres | AR = Σ customer balances = Σ unpaid invoices; AP = Σ supplier balances; inventory asset = valuation report; P&L from ledger = P&L from operations; trial balance = 0. These run on every PR against seeded data, including opening balances, returns and stock adjustments. |
| **Tenant isolation** | Vitest + Postgres as `app_user` | Every table: A cannot read/update/delete B; forged `business_id` insert fails; RLS enabled *and* forced; no `BYPASSRLS`; every service rejects a mismatched context. Also: `admin_app` cannot select tenant tables directly. |
| **Permission matrix** | Vitest | Auto-generated matrix of every action × every built-in role × (own/other business), asserting allowed/denied. Adding an action without a policy **fails the build**. Same for the admin app's roles. |
| **Idempotency** | Vitest | Duplicate submit returns the same record; two parallel submits produce exactly one invoice and one posting; crash-mid-write leaves nothing partial; replayed Paddle webhooks change nothing twice. |
| **Billing tests** | Vitest + recorded payloads | Trial transitions (day 0, day 9, day 10, day 10 + grace), read-only enforcement, plan limit grace bands, grandfathering after a price change, drift detection, dunning state changes, refund/credit linkage. |
| **E2E smoke** | Playwright | One scripted journey per phase: signup → onboard → product → invoice → payment → ledger/report; plus admin: login with 2FA → publish a plan → see it on pricing. Run at 390 px and 1440 px after every phase and on every production deploy. |
| **Accessibility** | axe-core in Playwright + manual keyboard pass | Zero critical violations on the eight key screens; full keyboard operability; visible focus; 4.5:1 text contrast; errors linked with `aria-describedby`; 44 px targets on phone. |
| **Import fixtures** | Vitest | Real-world messy files (`dd/mm/yyyy`, `1,234.50`, Arabic-Indic digits, duplicate phones, blank rows, wrong headers) with expected per-row errors. |
| **Output snapshots** | Vitest | PDF and Excel outputs are byte-stable for a given input and template version (hash snapshot), so a library upgrade cannot silently change an invoice. |
| **Performance smoke** | k6 or a Playwright timing assertion | Invoice list p95 < 300 ms server time at 10k invoices in a seeded business; report runs as a job, never blocks a request. |

### 12.2 Gates per phase

1. Typecheck, lint (including the logical-CSS and no-`any` rules) and build pass.
2. Money/tax/ledger coverage gate met; reconciliation invariants green.
3. Tenant isolation and permission matrices green (product **and** admin).
4. Playwright smoke for the phase green at 390 and 1440.
5. axe: zero critical issues on new screens; manual keyboard pass recorded.
6. Manual QA on a real mid-range Android phone, not just a viewport.
7. A restore drill is performed at least once per phase that touches the schema.
8. **Commit**, `PROGRESS.md` entry, and a written **"not verified"** list (for example: "camera scanning not tested on iOS Safari", "Paddle sandbox only, no live transaction", "restore drill done, not yet timed on production-size data").

### 12.3 CI and change discipline

GitHub Actions on every PR: install (cached) → typecheck → lint → unit/property → Postgres-backed integration (service container) → tenant/permission → build → Playwright smoke on preview → axe. Branch protection: no merge on red. Migrations are reviewed like code; **no destructive migration without a backup step and a rollback note**. The admin app has its own pipeline and cannot be deployed from a product-app PR.

### 12.4 Bug policy for money and data

Any wrong number is **P0**: reproduce, add a failing test, fix, add the reconciliation invariant that would have caught it, correct affected businesses with a linked adjusting entry (never an edit), and write a short postmortem. Any cross-tenant leak is **P0** with disclosure to affected businesses. Any admin action that is not in the audit log is **P0**.

---

## 13. Competition and the niche

| Product | Strength | Weakness we can exploit |
|---|---|---|
| **Zoho Books** | Deep accounting, real double-entry, global tax, ecosystem, cheap entry ($20/mo Standard, $15 annual, 3 users, 5,000 invoices; free under $50k revenue) | Overwhelming for a non-technical owner; assumes accounting knowledge; setup is a chart of accounts, not a business; rigid industry fit; a generic accounting UI rather than an owner's daily dashboard |
| **QuickBooks Online** | Brand trust, accountant network, ecosystem, inventory + payroll | Expensive (Simple Start ~$38/mo, Plus ~$140/mo in the US), US/UK-centric assumptions, price rises, cluttered for a small non-US business, weak multi-tax setup for unusual jurisdictions |
| **Vyapar** | Cheap (~$100–140/year for desktop + mobile), broad billing/inventory/GST features, huge SMB reach, offline desktop | India/GST-first; offline/desktop heritage; dense dated UI; rigid fields and fixed reports; no industry-shaped onboarding; weak global currency/tax flexibility |
| **Khatabook** | Free, household name for udhaar, tiny learning curve, massive distribution | Udhaar ledger only: no real invoicing, inventory, purchasing, expenses or accounting; no flexibility; not an owner's management system |
| **Local desktop POS/ERP vendors** | Local fit, hardware bundles, low price | Data trapped on one PC, no remote owner access, dated UX, paid upgrades, backup is the owner's problem |

**The niche to win first:** *the owner-managed, English-speaking small business in an emerging market — 1–3 locations, 2–15 staff — that has outgrown Excel and WhatsApp but will not adopt Zoho or QuickBooks because setup is a project and the UI assumes an accountant.*

Concretely, the beachhead I recommend is **the UAE and wider GCC retail/pharmacy/salon trade, with English-speaking Pakistan as the second market**: high smartphone penetration, VAT regimes that reward per-business tax configuration, a large expatriate owner class that already pays in USD, and no dominant cheap product that feels premium. Sell through accountants (free accountant seat) and industry WhatsApp groups, not paid ads.

Why this wedge and not "everyone globally":

1. **Owner-first, not counter-first.** The dashboard, receivables ageing, cash position and "needs attention" strip are designed for 15 minutes at night, which is a positioning claim a cashier-first POS cannot make.
2. **Genuinely configurable without a developer.** Industry templates + custom fields + owner-defined statuses/categories/units + role builder + report builder. A pharmacy and a salon should not see the same screens; Zoho and QuickBooks make them configure their way to that.
3. **Global by data, local by feel.** Any currency, any tax rates (including inclusive, compound and 0/2/3-decimal), any date/number format, any fiscal year — with no code change. That is rare in this price band.
4. **Premium, calm UI.** In a category where the norm is an admin template, looking like Linear/Stripe is a real differentiator for an owner spending their own money.
5. **Trust as a feature.** Export anything anytime, append-only ledger, accountant access, documented backups, and read-only rather than data hostage on non-payment.

**Not competing on:** price with Khatabook (free), breadth with Zoho, offline with Vyapar, or payroll with QuickBooks. Compete on owner insight, flexibility and polish.

---

## 14. Risks and effort estimate

### 14.1 Risks, honestly

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| 1 | **A 10-day trial is short for a non-technical owner** — they sign up, get interrupted, and expire before value lands | High | High | Onboarding to first invoice in under 10 minutes; sample data; checklist; reminders at day 6/8/9 with a "we'll help you finish setup" link; a one-time 7-day extension the owner can claim in-app (audited, once per business) |
| 2 | **Payment provider review** (Paddle rejects or delays the account) | Medium | High | Apply early, before the product is finished; publish terms/privacy/refund pages first; keep Polar/Creem as tested fallbacks; do not launch paid ads before approval |
| 3 | **A money correctness bug** destroys the trust the whole product depends on | Medium | Very high | Double-entry + invariants + property tests + append-only + idempotency + P0 policy; no money code written by AI without tests |
| 4 | **Cross-tenant data leak** | Low–Medium | Very high | Forced RLS, non-BYPASSRLS role, composite FKs, automated isolation tests, audited admin surface, no admin bypass branch |
| 5 | **Scope creep through "flexibility"** — becoming a no-code platform | High | High | Flexibility only through the fixed catalogue (fields, statuses, templates, reports, numbering); every request maps to an existing extension point or is declined |
| 6 | **USD pricing vs local purchasing power** — $19 is a lot in Pakistan, cheap in the UAE | High | Medium | Two price tiers of the same plan set with regional price overrides (Phase 4) and annual discounts; start where ARPU supports the price (GCC) |
| 7 | **Global tax complexity** tempts us into per-country code | High | Medium | Tax is data; e-invoicing explicitly out of scope; supported-country list on the pricing page |
| 8 | **E-invoicing mandates** (Saudi ZATCA, India, EU ViDA, Malaysia) make a market unsellable | Medium | High | Launch list excludes mandate-active markets until an adapter exists; state it publicly |
| 9 | **Owner expects offline** because competitors offer it | High | High | Honest positioning at signup and in marketing; target owners with reliable home/office internet; never promise offline writes |
| 10 | **Solo bandwidth**: this plan is large | High | High | Phase gates; cut Phase 4 ruthlessly; AI for scaffolding and tests, never for untested money logic; no custom feature requests before Phase 2 |
| 11 | **Design quality slips under delivery pressure** | Medium | High | Tokens + primitives frozen at Phase 0; lint rule against ad-hoc styles/colours; visual regression on the eight screens; design review at each phase gate |
| 12 | **Support load** from non-technical users, across time zones | High | Medium | Onboarding, tooltips, in-app help, a real help centre, a support inbox with canned answers, published hours; weekly top-10 ticket review that fixes the product, not the ticket |
| 13 | **Excel/CSV import chaos** | High | Medium | Per-row errors, downloadable error report, re-upload loop, conservative history import, fixtures from real messy files |
| 14 | **Backup exists but restore fails** | Low | Very high | Quarterly rehearsed restore with recorded timings; manifest checksums; reconciliation invariants after every restore |
| 15 | **FX / vendor card failure** takes the stack down | Medium | High | Two cards, prepaid credits, 2–3 months USD runway, documented vendor list with fallbacks |
| 16 | **Chargebacks and trial abuse** | Medium | Medium | Paddle handles disputes; trial caps per account; Turnstile; device/email heuristics; block disposable domains |
| 17 | **iOS PWA limits** (no push in some versions, install friction) | Medium | Low–Medium | Do not depend on push for critical flows; email and in-app reminders are primary; native shell is a Phase 4 decision |
| 18 | **Performance for distant regions** on a single DB primary | Medium | Medium | Query budget, caching, async reports, read replica when measured; disclose latency rather than over-promise |

### 14.2 Effort estimate (one developer + AI)

Assumes ~30 productive hours/week, AI for scaffolding/boilerplate/tests, no designer on staff, and the scope as written — not a wish list.

| Phase | Scope | Estimate |
|---|---|---|
| **0. Design foundation + prototype** | Tokens, ~40 primitives, eight screens × 390/820/1440 × two themes, screenshots, approval loop | **2–3 weeks** |
| **Thin MVP (§1.3)** | Signup, trial, billing, onboarding, customers, products, invoices + PDF, udhaar ledger, expenses, three reports, minimal admin | **5–7 weeks** |
| **1. MVP core + billing essentials** | Auth, accounts/businesses, RLS, onboarding, templates, catalog, sales, credit, expenses, basic reports, settings, exports, PWA, ledger, idempotency, audit, trial/billing, admin essentials | **8–10 weeks** |
| **2. Inventory, purchasing, suppliers** | Stock movements and valuation, bills/POs/receipts/returns, supplier ledger, barcode, stock reports | **4–5 weeks** |
| **3. Accounting, tax, exports, accountant** | Chart of accounts, statements, period locks, tax summary, accountant pack, report builder, full designer, role builder completion, FX documents | **5–6 weeks** |
| **4. Reach and polish** | WhatsApp Cloud API, scheduled emails, multi-location, bank CSV import, public API, regional pricing, languages | **3–5 weeks** |
| **Admin: full panel** | Plans/pricing sync, flags, businesses, impersonation, metrics, roles, settings versioning UI | **3–4 weeks**, partly parallel with Phase 1–2 |
| **Hardening and launch prep** | Pen-test pass, restore drill, load test, legal pages, Paddle review, support setup | **2–3 weeks** |

**Realistic totals**

- **Thin MVP path (Phase 0 + §1.3 + minimal admin + launch prep): ~7–9 weeks.**
- **Paid pilot (Phase 0 + 1 + billing + admin essentials): ~13–17 weeks.**
- **Credible MVP (through Phase 2 + full admin): ~21–26 weeks.**
- **Launch-ready for accountants (through Phase 3): ~26–32 weeks.**
- **Phase 4: +3–5 weeks**, only after usage data says which parts matter.

**Confidence: medium.** The two biggest uncertainties are outside the code: Paddle's approval timeline, and how much real-world import/onboarding friction the first 20 businesses reveal. Add a 25% buffer, and do not promise customers a date until five businesses have paid.

---

## 15. Decisions, and what is still open

**Approved 1 December 2026** with four changes, now reflected in this plan: a THIN MVP option (§1.3), a stack simplification review (§2.3), Paddle approval as the first billing task (§7.3) and a Pakistan selling/tax section (§10.5).

| # | Decision | Where |
|---|---|---|
| 1 | No reference screenshots. Nine public sites studied directly for craft only; no brand, copy or layout copied. | §0.5 A8, `docs/design-notes.md` |
| 2 | Beachhead: retail in the UAE/GCC, English only; Pakistan second. The product stays universal. | §0.5 A9, §13 |
| 3 | Two brand directions in the prototype; the founder picks one. | §6.6 |
| 4 | Paddle, Payoneer and an international card are being set up by the founder. | §7.3 |
| 5 | Placeholder ladder $14 / $29 / $59 monthly, annual = 10 months, all editable in the admin panel. | §7.5 |

**Still open — needed before Phase 1, not before the look review:**

1. **The private GitHub repository URL.** The local repository is initialised and committed; no remote is configured yet.
2. **Which brand direction**, after the prototype review.
3. **Paddle approval status**, which decides whether billing ships early or late in Phase 1.

**Nothing beyond Phase 0 will be built until you approve the prototype.**

---

## Appendix: sources checked (1 December 2026)

- Paddle pricing and fees: `paddle.com/pricing` (5% + $0.50 per checkout transaction; custom pricing for high volume).
- Paddle payouts: `paddle.com/help/manage/get-paid/when-and-how-do-i-get-paid` and `.../is-there-a-fee-taken-for-payouts` (monthly, $100 minimum, wire or Payoneer, $15 SWIFT in some cases).
- Paddle supported/unsupported seller countries: `paddle.com/help/start/intro-to-paddle/which-countries-are-supported-by-paddle` (Pakistan not on the unsupported list; every seller reviewed).
- Paddle Billing price model: `developer.paddle.com/api-reference/prices/create-price` (prices are catalog objects per product and billing interval; a change means a new price, old ones archived).
- Lemon Squeezy closure: `lemonsqueezy.com` banner and `docs.lemonsqueezy.com/help/getting-started/get-paid` (no new sign-ups from 16 Nov 2026; payments stop 31 Mar 2027).
- Merchant-of-record seller-country comparisons: `getpaidatlas.com/compare/paddle-vs-lemon-squeezy`, `founderpayouts.com/guides/paddle-alternatives`, `nonresidentbanking.org` comparison (Polar, Dodo, Creem, Freemius seller-country status: Dodo does not list Pakistan; Polar uses Stripe Connect Express).
- Competitor prices: `zoho.com/us/books/pricing` (Standard $20/mo, $15 annual, 3 users, 5,000 invoices); `vyaparapp.in/pricing` (Gold $99.99/yr, Platinum $139.99/yr, desktop + mobile); QuickBooks and Xero list prices from `fiscalinsights.com` and `biztooldesk.com` buyer guides (QuickBooks Simple Start $38/mo, Plus $140/mo).

Costs in §10 are planning estimates, not vendor quotes; re-check them at the start of each phase.
