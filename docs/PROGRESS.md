# Progress

## Phase 0 — design foundation and clickable prototype

**Date:** 1 December 2026
**Status:** complete, awaiting approval of the look. **Phase 1 has not started.** No backend, database, auth or billing code exists.

### Shipped

- **Repository:** initialised, `main` branch, `.gitignore` covering dependencies, build output, env files, databases, keys and local tooling.
- **Design tokens:** OKLCH semantic palette with equal light/dark sets, two brand directions (Nizam / Daftar), type scale, spacing, radius, three shadow levels, motion durations and breakpoints. All in `src/app/globals.css`.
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
- **Extras:** `/design` system gallery, two brand directions switchable in the top bar, 54 screenshots (9 screens × 390/820/1440 × light/dark) in `docs/screenshots/`, reproducible Playwright capture script at `scripts/screenshots.mjs`.
- **Docs:** `docs/saas-plan.md` updated with the THIN MVP, stack simplification review, Paddle approval checklist and Pakistan selling/tax section; `docs/design-notes.md` records the design decisions.

### Stack used for the prototype

Next.js 15.5.29 (App Router), React 19.3.1, TypeScript 5.9.3, Tailwind CSS 4.3.5, lucide-react. Playwright 1.65.2 is a dev-only dependency for screenshots. No UI kit, no chart library — charts are hand-built SVG on the tokens.

### Checks actually run

- `bun run typecheck` — pass, no errors.
- `bun run build` — pass, 12 routes, 103 kB shared JS.
- Production server (`next start`) served every route with HTTP 200; screenshots were captured against it, not the dev server.
- 54 screenshots generated; every one opened during review at least once at 1440 and/or 390, with spot checks at 820 and in dark mode.
- Fixed during review: unlayered CSS overriding Tailwind utilities (Export button wrongly visible on phone), stretched empty card on the dashboard, cramped mobile invoice table, pricing/admin pages rendered as flex rows by the screenshot helper, inconsistent “needs attention” counts between dashboard and inventory.

### Not verified — read this before trusting the prototype

- **No automated tests.** There is no unit, component, visual-regression or E2E suite. Interactions were exercised by hand and by the capture script, not asserted.
- **No accessibility audit.** No axe, Lighthouse or screen-reader pass. Focus styles, target sizes, labels and reduced-motion support are implemented, but contrast ratios and keyboard order were not measured.
- **Only Chromium was tested** (the Playwright Chromium build). No Safari, Firefox, iOS Safari or real Android device.
- **Phone rendering was checked as emulated viewports**, not on a physical device.
- **Not every screen was reviewed at every size/theme.** All eight screens plus `/design` were reviewed at 1440 light; dashboard, invoice, ledger, inventory, report, pricing and admin were reviewed at 390 light; dashboard, invoice, pricing and admin were reviewed in dark. The remaining 820 and dark variants exist but were not individually inspected.
- **Interactions were not systematically clicked through.** The onboarding Continue and the screenshot states were exercised; sheets, dialogs, command palette, filters and the simulated payment were not each tested end to end.
- **Brand B (Daftar) was only spot-checked** on the design page and dashboard, not across all eight screens.
- **No PDF, Excel or email output exists**; those buttons show toasts.
- **No persistence**: refreshing resets state; onboarding does not create anything.

### Known issues / deliberate limitations

- The mobile admin panel has no navigation to the other admin sections (only the plans screen was in scope).
- The inventory saved-view row scrolls horizontally on phone; “Expiring” and “Archived” sit off-screen.
- Tables switch to card rows at 820 px; tablet landscape at 900 px therefore shows cards rather than a table.
- Date fields are read-only text in the prototype to avoid a US-format native picker.
- The screenshot script hides the mobile action bar and reflows the fixed sidebar; images are therefore full-page renders, not literal viewport captures.

### Next

1. Your approval of the look, plus a choice between Nizam and Daftar.
2. Then Phase 1 — auth, tenancy and RLS, onboarding persistence, catalog, sales, udhaar ledger, expenses, reports, billing — with the §12 quality gates.
3. Nothing from Phase 1 starts before that approval.
