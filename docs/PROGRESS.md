# Progress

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
