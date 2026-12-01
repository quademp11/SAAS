# Design notes — Phase 0

**Date:** 1 December 2026
**Scope:** design tokens, component primitives, eight-screen clickable prototype, `/design` gallery.
**Status:** awaiting your approval of the look. No backend, database or auth exists.

---

## 1. How to run and review

```bash
bun install
bun run dev            # http://127.0.0.1:3000
```

- `/dashboard`, `/sales/new`, `/customers/c-1042`, `/inventory`, `/reports`, `/onboarding`, `/pricing`, `/admin/plans`
- `/design` — every token and primitive, both brand directions, the reference notes
- Theme toggle (sun/moon) and brand toggle (Nizam/Daftar chip) live in the top bar; both persist in `localStorage`
- `bun run screenshots` regenerates `docs/screenshots/` (needs `PLAYWRIGHT_BROWSERS_PATH=./.playwright-browsers` after `bun x playwright install chromium`)
- `bun run test:a11y` runs the axe audit against a running server and writes `docs/a11y/report.json`
- `bun run test:e2e` runs the 10-step click-through test against a running server

Everything on screen is mock data in `src/lib/data.ts` and `src/lib/money.ts`. Nothing is saved.

---

## 2. The decisions that matter

### 2.1 Calm density, not airy emptiness

The product is used at 9pm on a phone by an owner who wants to understand a month, so the interface is **denser than a marketing page and quieter than a POS**. Cards are 16 px radius with a hairline border and one very low-opacity shadow; whitespace inside cards is 20 px on desktop and 16 px on phone. Data rows are 44 px, which fits a thumb and still shows 12 rows on a laptop.

The marketing page takes the opposite approach: one idea per band, 36–54 px headline, 80–120 px vertical rhythm. That is the Stripe influence, and it stops at the pricing page — the product never gets that spacious.

### 2.2 Numbers are the interface

Money is always right-aligned, tabular, and in one format (`AED 8,420.00`). KPI values are 22 px on phone and 28 px on desktop with −0.03em tracking; supporting labels are 11.5–12.5 px. Trend pills pair an arrow with colour so the meaning survives a greyscale screenshot.

The invoice composer keeps a single large total, a paid amount and a balance in that order. The customer ledger leads with one outstanding number and a credit-limit meter, then the running rows. This is the Khatabook lesson (a balance is a conversation, not a ledger) applied to a product that still keeps a real ledger underneath.

### 2.3 Plain language over accounting vocabulary

Zoho Books and QuickBooks assume the reader knows what a control account is. Here: “Money owed to you”, “Goes to the udhaar ledger”, “Paid in full”, “This needs internet”, “Expired means read-only, not locked out”. Accounting terms appear only in the report footnote (“cash basis, not accrual”) where an accountant needs them. That is the Zoho/QuickBooks lesson used as a negative reference.

### 2.4 Two brand directions, one skeleton

Both directions share every layout and component. Only colour, display type and the logo mark change:

| | Nizam (A) | Daftar (B) |
|---|---|---|
| Accent | Deep indigo `oklch(0.515 0.165 273)` | Terracotta `oklch(0.548 0.145 38)` |
| Neutrals | Cool grey | Paper-warm |
| Display type | Inter, tight tracking | Instrument Serif for page titles and marketing only |
| Mark | Two ledger rules forming a rising bar pair | Stitched-spine ledger block |
| Feels like | Stripe · Linear · Vercel | Notion · Mercury |

Nizam is the safer, more “software” choice. Daftar is warmer and more memorable but risks reading editorial if the serif creeps into card titles — it is deliberately limited to `h1` and the marketing headline.

### 2.5 Motion is felt, not watched

120–140 ms for hover/focus/colour, 170–200 ms for sheets, dialogs and toasts, 300 ms for progress fills. One easing curve (`cubic-bezier(0.22, 0.68, 0.28, 1)`). `prefers-reduced-motion` kills all of it. Nothing in the product UI loops except the skeleton shimmer.

### 2.6 Accessibility built into the primitives

- Visible `:focus-visible` ring on every interactive element, 2 px accent with 2 px offset
- 44 px minimum targets on phone (buttons are 36 px on desktop, 44 px in auth/onboarding and the mobile action bar)
- Badges always pair colour with text; the trend pill pairs colour with an arrow
- Sheets and dialogs close on Escape, lock body scroll and are labelled with `role="dialog"`/`aria-modal`
- Tables use real `<table>` semantics; the mobile version is a list of readable rows rather than a squeezed table
- `<html lang="en">`, skip link, labelled inputs, `aria-live` on toasts

**Measured:** axe-core 4.14 over all nine screens in both themes at 390/820/1440, plus both brands at 1440 — 72 runs, **zero WCAG 2.0/2.1/2.2 A/AA violations**, report in `docs/a11y/report.json`. The first pass found real failures, fixed in the tokens rather than muted: warning amber `0.63 → 0.545` and info blue `0.552 → 0.515` in light, muted grey `0.552 → 0.522` (it was 4.44:1), Brand B muted/info darkened to match, and dark-mode danger buttons now use dark ink on their light red instead of white. Two aria-labels were rewritten to contain their visible text, and scrollable table wrappers became keyboard-focusable. What axe cannot judge — focus order, reading order, screen-reader phrasing — is still unverified.

---

## 3. Tokens

- **Colour:** OKLCH ramps, semantic aliases only (`--bg`, `--surface`, `--surface-2`, `--line`, `--ink`, `--ink-2`, `--muted`, `--accent`, `--accent-soft`, `--good`, `--warn`, `--bad`, `--info`). Light and dark are separate token sets with the same names, so no component knows which theme is active.
- **Type:** Inter variable for everything; Instrument Serif only for Brand B display. Scale 10.5 / 11.5 / 12.5 / 13.5 / 14 / 19 / 22 / 26 / 30 / 38 / 54. Negative tracking above 18 px.
- **Spacing:** 4 px base, used at 4/6/8/10/12/14/16/20/24/32/40.
- **Radius:** inputs 10, cards 16, sheets 20, pills 999.
- **Depth:** three shadow levels, all low-opacity and layered; the hairline border is the primary separator. In dark mode shadows get stronger but the border still does the work.
- **Breakpoints:** 390 phone, 820 tablet, 1024 desktop with sidebar, 1440 wide. Phones from 360 to 430 share the 390 layout.

### 3.1 What changes at each breakpoint

| Element | 390 | 820 | 1024+ |
|---|---|---|---|
| Navigation | Bottom tab bar + command palette | Bottom tab bar | 248 px sidebar + top bar search |
| Dashboard KPIs | 2 × 2 | 2 × 2 | 4 across |
| Charts | Stacked, full width | Stacked | Sales chart 1.6fr, donut 1fr |
| Invoice composer | One column, sticky save bar | One column | Two panes, 340 px summary |
| Tables | Card rows | Card rows | Full table with sticky header |
| Customer ledger | Rows as cards, balance always visible | Cards | Table + side panels |
| Onboarding | One question per screen, progress bar | Single column | Step rail + form |
| Pricing | Stacked cards | Stacked | Three across |

---

## 4. What each reference actually influenced

| Reference | Taken | Not taken |
|---|---|---|
| **Stripe** | Type-led hero, one idea per band, gradient only as atmosphere, plainly stated prices | Brand blue, gradients inside the product, copied copy |
| **Linear** | Dense app chrome, quiet sidebar, keyboard-first (⌘K, N), low-contrast dark borders, product-as-hero | Dark-only identity, monospace type, purple-black palette |
| **Notion** | Neutral surfaces, forgiving structure, one-sentence empty states | Emoji navigation, hand-drawn illustration |
| **Vercel** | Monochrome restraint, precise small type, hairlines over heavy shadows, compact chips | Pure black marketing, geometric display face |
| **shadcn dashboard** | Familiar KPI-card and data-table anatomy, sticky headers, neutral baseline | Copied layout or default component styling |
| **Zoho Books** | Negative: how much accounting vocabulary is assumed | Dense form grids, feature-first nav, saturated blue |
| **QuickBooks** | Visible totals and exports as trust signals | Upsell banners inside the product, mega-menu |
| **Vyapar** | Invoice speed and very large totals | Dated gradients, cluttered toolbar |
| **Khatabook** | Balance-first udhaar conversation, plain reminder language | Consumer illustration style, red brand |

No logo, wordmark, copy, illustration or exact layout was copied. The two names (Nizam, Daftar) and marks are original placeholders.

---

## 5. What is deliberately fake in this prototype

- All data is static mock data; refreshes reset local state
- Save, payment, export, WhatsApp and admin publish actions show toasts but write nothing
- Checkout is a simulated Paddle flow with disabled card fields; the real checkout never renders inside our UI
- Date fields are read-only text so the prototype does not show a US-format date picker
- The PDF preview button does not render a PDF
- The command palette navigates the prototype, it does not search data
- Sample business is Marwa Trading, a Dubai retailer in AED with 5% VAT — the agreed beachhead, kept universal underneath

---

## 6. Questions for the look review

1. **Brand:** Nizam (indigo, Inter) or Daftar (terracotta, serif titles)?
2. **Density:** is the dashboard too dense, about right, or too airy for a 9pm phone session?
3. **Money hierarchy:** is the invoice total large enough, and is the paid/balance block in the right place?
4. **Phone navigation:** five bottom tabs (Home, Sell, Stock, Reports, More) or four plus a floating “New sale”?
5. **Anything that reads as a template** rather than a product — name it and it gets rebuilt before Phase 1.
