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
- `/design` — every token and primitive, the chosen brand, the reference notes
- Theme toggle (sun/moon) lives in the top bar and persists in `localStorage`. The brand toggle was removed once the direction was chosen (see §2.4).
- `bun run screenshots` regenerates `docs/screenshots/` (needs `PLAYWRIGHT_BROWSERS_PATH=./.playwright-browsers` after `bun x playwright install chromium`)
- `bun run test:a11y` runs the axe audit against a running server and writes `docs/a11y/report.json`
- `bun run test:e2e` runs the 9-step click-through test against a running server
- `bun run test:keyboard` tabs through every screen and reports focus order, rings and modal containment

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

### 2.4 The chosen direction, and the one left in docs

**Growza ships** — as a working name only (see §2.7). Daftar was built and compared during Phase 0, then removed from the product UI; its tokens, type pairing and mark are recorded here in case the name or the indigo ever stop fitting. Both directions shared every layout and component — only colour, display type and the logo mark differed:

| | Growza (chosen) | Daftar (alternative) |
|---|---|---|
| Accent | Deep indigo `oklch(0.515 0.165 273)` | Terracotta `oklch(0.548 0.145 38)` |
| Neutrals | Cool grey | Paper-warm |
| Display type | Inter, tight tracking | Instrument Serif for page titles and marketing only |
| Mark | Two ledger rules forming a rising bar pair | Stitched-spine ledger block |
| Feels like | Stripe · Linear · Vercel | Notion · Mercury |

This direction was chosen because it reads as software rather than editorial, and because the indigo/teal pairing carries the finance cues without the warm, retail-shop feel of Daftar. The risk is that it is familiar — the craft has to carry it. Daftar stays a documented fallback: it is warmer and more memorable, but its serif must stay limited to `h1` and the marketing headline or the product reads like a blog.

### 2.5 Motion is felt, not watched

120–140 ms for hover/focus/colour, 170–200 ms for sheets, dialogs and toasts, 300 ms for progress fills. One easing curve (`cubic-bezier(0.22, 0.68, 0.28, 1)`). `prefers-reduced-motion` kills all of it. Nothing in the product UI loops except the skeleton shimmer.

### 2.6 Accessibility built into the primitives

- Visible `:focus-visible` ring on every interactive element, 2 px accent with 2 px offset
- 44 px minimum targets on phone (buttons are 36 px on desktop, 44 px in auth/onboarding and the mobile action bar)
- Badges always pair colour with text; the trend pill pairs colour with an arrow
- Sheets and dialogs close on Escape, lock body scroll and are labelled with `role="dialog"`/`aria-modal`
- Tables use real `<table>` semantics; the mobile version is a list of readable rows rather than a squeezed table
- `<html lang="en">`, skip link, labelled inputs, `aria-live` on toasts

**Measured:** axe-core 4.14 over all nine screens in both themes at 390/820/1440 — 54 runs, **zero WCAG 2.0/2.1/2.2 A/AA violations**, report in `docs/a11y/report.json` (the second brand was removed from the UI, so no Brand B runs remain). A separate keyboard pass (`bun run test:keyboard`) tabs through every screen: 0 flags across 9 screens, all 255 stops carry a visible 2 px focus ring, modal focus stays contained and Escape returns focus to the trigger. The earlier 72-run figure in PROGRESS belongs to the two-brand build.

What axe cannot judge — whether the focus order is meaningful, reading order, and screen-reader phrasing — is still unverified, as is the actual behaviour of `prefers-reduced-motion`.

---

## 2.7 Name availability — checked 2 December 2026

> Growza is a working name pending domain and trademark checks; Nizam and Daftar were earlier candidates.

The name is held in one place — `src/lib/brand.ts` (name, tagline, logo placeholder, domain placeholder, support-email placeholder) — and every surface reads it through those fields or their translation keys, so a further rename is one edit. Findings below come from a web search only: no registrar, WHOIS or trademark database was queried.

**What I found myself**

- **The Framer/Webflow template.** “Growza — Website Template for Framer”, a $49 marketing-agency template by Omar Elabd on the Framer Marketplace; the same template is also listed on Webflow and as a $49 Figma community file, with a live preview at `growza.framer.website`. A template rather than a software product, but it holds the name in search results for design buyers.
- **GrowZA, South Africa.** `growza.co.za`, “GrowZA Social Investment Agency” in Johannesburg — an NPO (263-706) and PBO (930072989) founded 2011, 2–10 employees, doing social-investment strategy and fund management. Unrelated category and the clearest reason “-za” reads as South African.
- **`growza.me` — the closest conflict in category.** “GrowZa — CRM, WhatsApp Marketing & Billing for Salons, Gyms, Cafés & Clinics in India”, run by Growza Technologies Pvt Ltd. A live product with billing, POS, stock, GST and **udhaari** for small businesses: the same job as this product, in a neighbouring market.
- **`growza.io`** — “Growza — Performance Creative Agency for Ecommerce Brands”, a live marketing agency, not software.
- **`growza24k.com`** — a Saudi, Arabic-first advertising and analytics agency trading as “Growza”: the name already in use inside the GCC market this prototype's sample data comes from.
- **Other small users:** `growza.net` (digital marketing), `growzaconsulting.com` (Growza Consulting, Kolkata staffing) and a LinkedIn “Growza-za” lead-generation outfit.
- **No accounting, invoicing or bookkeeping SaaS called exactly Growza was found.** Searches for Growza, Growza.io, Grow-za and Growzaa returned the marketing agencies, the Indian billing product and design templates; a Dribbble “Growza – Finance Management App” shot is a landing-page concept, not a shipped product.

**The domains**

- `growza.com` resolves — to an unrelated personal site about democratic reform (a self-published constitution), not a product. It is in use, so it is taken.
- `growza.io` is live (the performance agency), `growza.me` is live (the Indian billing product) and `growza.co.za` is live (the NPO).
- `growza.app` resolves to a Squarespace “Coming Soon — we're under construction” page: registered, not in service.
- **I cannot confirm ownership or price for any of them.** No WHOIS, registrar or broker lookup was available here, and none of these pages quoted a sale price.

**Risk of “-za”**

`za` is South Africa's country-code TLD, and GrowZA in Johannesburg actively uses the capital-ZA spelling. For a global product sold from the UAE/GCC sample market, “Growza” therefore reads as a South African organisation to anyone who knows the code — a false geographic signal that copy has to explain away, and one a neutral name would not carry. It also makes the `.za` namespace feel like the brand's natural home, which is the wrong first impression for an AED-billed product.

**Not verified**

- **Trademark registers:** UAE Ministry of Economy, UKIPO, USPTO, EUIPO, CIPC (South Africa) and IP India were not searched — no register was queried.
- **App stores:** Apple App Store and Google Play listings were not checked.
- **Social handles:** X, Instagram, LinkedIn, TikTok and GitHub were not checked (LinkedIn surfaced two Growza/GrowZA companies, which suggests at least some handles are taken).
- Whether any of the above would oppose a filing, common-law or prior-use rights, and whether `growza.com`, `.io` or `.app` are for sale or at what price.

**Recommendation:** keep Growza as the working name for the prototype, but treat `growza.me` as a real category conflict and the “-za” reading as a positioning cost. Run a formal trademark search and settle the name before Paddle onboarding, invoicing or buying a domain.

---

## 3. Tokens

- **Colour:** OKLCH ramps, semantic aliases only (`--bg`, `--surface`, `--surface-2`, `--line`, `--ink`, `--ink-2`, `--muted`, `--accent`, `--accent-soft`, `--good`, `--warn`, `--bad`, `--info`). Light and dark are separate token sets with the same names, so no component knows which theme is active.
- **Type:** Inter variable for everything. Instrument Serif was only used for the discarded Daftar alternative and is no longer shipped. Scale 10.5 / 11.5 / 12.5 / 13.5 / 14 / 19 / 22 / 26 / 30 / 38 / 54. Negative tracking above 18 px.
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

No logo, wordmark, copy, illustration or exact layout was copied. The mark is original and still a placeholder; Daftar was explored and discarded.

---

## 5. What is deliberately fake in this prototype

- All data is static mock data; refreshes reset local state
- Save, payment, export, WhatsApp and admin publish actions show toasts but write nothing
- Checkout is a simulated Paddle flow with disabled card fields; the real checkout never renders inside our UI
- Date fields are read-only text so the prototype does not show a US-format date picker
- The PDF preview button does not render a PDF
- The command palette navigates the prototype, it does not search data
- Sample business is Marwa Trading, a Dubai retailer in AED with 5% VAT. That is **sample data only**: the core is universal — any country, any currency, any tax system — and no product rule assumes the Gulf
- Brand strings (name, tagline, logo placeholder, domain, support email) live in `src/lib/brand.ts` and are read through translation keys; no brand literal sits in a component, page title, metadata field or mock-data row

---

## 6. Questions for the look review

1. **Brand:** direction approved; **Growza** is the working name. Revisit only if the checks in §2.7 force a rename.
2. **Density:** is the dashboard too dense, about right, or too airy for a 9pm phone session?
3. **Money hierarchy:** is the invoice total large enough, and is the paid/balance block in the right place?
4. **Phone navigation:** five bottom tabs (Home, Sell, Stock, Reports, More) or four plus a floating “New sale”?
5. **Anything that reads as a template** rather than a product — name it and it gets rebuilt before Phase 1.
