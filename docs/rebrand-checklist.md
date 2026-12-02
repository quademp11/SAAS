# Rebrand checklist

**Working name: Growza.** Treat every rename as this checklist, not a search-and-replace.
Phase 0 is a prototype: no auth, billing, email or PDF output exists yet, so items marked
**(later)** are recorded now and executed when that surface is built.

The code side is already one edit. Everything else is not code.

---

## 1. What changes in the repository

| What | Where | Notes |
|---|---|---|
| Name, legal entity, tagline, logo placeholder, brand colour roles | `src/lib/brand.ts` | The only place the name is written. Change it here and nowhere else. |
| Domain, support address, email sender, app URL, auth callback, Paddle webhook | `src/lib/brand.ts` via env | Values come from the environment; defaults derive from the domain. |
| Palette values | `src/app/globals.css` | `--accent`, `--accent-soft`, `--teal` etc. `brand.colors` names the roles. |
| Page title, description, footer, support label | `src/lib/brand.ts` (`messages`) | Consumed by `layout.tsx`, `app-shell.tsx`, `pricing/page.tsx`. |
| Env var names and local defaults | `.env.example` | Keep names stable across a rename; only values change. |
| Screenshots and docs | `docs/screenshots/`, `docs/*.md` | Regenerate with `bun run screenshots`; update the name check and this file. |

**Verify:** `bun run test:brand` (also runs first in `bun run build`) fails if the name appears
anywhere outside `src/lib/brand.ts` and `docs/`.

---

## 2. Domain and DNS

- [ ] Decide the name, then buy the primary `.com` plus the defensive set (`.app`, `.io`, the local ccTLD). Check trademark registers **before** buying.
- [ ] Apex and `www` records point at the host; TLS certificate issued and auto-renewing.
- [ ] Redirect the old domain to the new one with 301s, path-preserving, for at least a year.
- [ ] Keep the old domain registered after the redirect; expiry of the old name is how links silently break.
- [ ] Update every hard-coded link: docs, pricing page, invoices, email signatures, QR codes, app-store listings.
- [ ] Search Console / analytics property moved, sitemap and `robots.txt` point at the new host, canonical URLs updated.
- [ ] Set `NEXT_PUBLIC_BRAND_DOMAIN`, `NEXT_PUBLIC_APP_URL` in the hosting environment and redeploy (public values are baked at build time).

## 3. Email deliverability and identity

- [ ] Mailbox and aliases on the new domain: `support@`, `billing@`, `legal@`, `security@`, `no-reply@`.
- [ ] Sender identity: `brand.emailFrom` (`Name <address>`) and a monitored `Reply-To`.
- [ ] **SPF** TXT updated to the sending provider's include, old domain's SPF retired only after cutover.
- [ ] **DKIM** selector published for the provider; both old and new domains signing during transition.
- [ ] **DMARC** published (`p=none` first, then `quarantine`/`reject`) with a reporting address; check alignment passes.
- [ ] Return-path / bounce domain configured, and the provider's domain verification re-run.
- [ ] Test deliverability to Gmail, Outlook and a corporate domain; confirm SPF, DKIM and DMARC all pass in the headers.
- [ ] **(later)** Transactional templates: verification, password reset, receipt, trial reminders, dunning — logo, header, footer, legal entity, plain-text version, unsubscribe.
- [ ] **(later)** Email link bases use `brand.urls.app`; no template hard-codes a hostname.

## 4. Auth and callback URLs

- [ ] `AUTH_CALLBACK_URL` / `NEXT_PUBLIC_APP_URL` set for the new origin.
- [ ] OAuth/OIDC redirect URIs registered for every provider (Google, Microsoft, Apple) — add the new ones **before** removing the old.
- [ ] Allowed origins / CORS allowlists, cookie domain, and `SameSite`/`Secure` settings for the new host.
- [ ] Email-verification and password-reset link bases.
- [ ] CSP `connect-src`/`form-action` and any `report-uri` updated.
- [ ] **(later)** Session cookie name and JWT issuer/audience if they embed the brand or host.

## 5. Billing — Paddle

- [ ] Paddle account/vendor name, payout entity and tax details.
- [ ] **Statement descriptor**: what the customer sees on a card statement — change it deliberately, it affects chargebacks.
- [ ] Product and price catalog display names; price IDs stay stable, so no re-purchase of existing subscriptions.
- [ ] Checkout approved domains / default payment link updated to the new domain.
- [ ] `PADDLE_WEBHOOK_URL` updated in Paddle and in the environment; rotate the webhook secret; confirm a test delivery and signature verification.
- [ ] Terms, privacy and refund URLs referenced by checkout point at the new pages.
- [ ] **(later)** Customer portal and subscription-management links; receipts and invoices carry `brand.legalName`.

## 6. Legal and trust

- [ ] Terms of service, privacy policy, refund policy, DPA and subprocessor list: entity name, registered address, jurisdiction, contact addresses, effective date.
- [ ] Cookie banner and cookie policy wording.
- [ ] Trademark filing/clearance under the new name; company registration if the entity name changes.
- [ ] Copyright line and footer legal text (`messages["footer.copyright"]`).
- [ ] Security page, status page and trust centre references.

## 7. Documents, assets and metadata

- [ ] Favicon set (`favicon.ico`, SVG, `apple-touch-icon`), `manifest.webmanifest` name/short name/icons, theme colour.
- [ ] Logo files: the mark in `BrandMark` is a placeholder; replace it, then update `brand.logo`.
- [ ] Open Graph / Twitter card images and their alt text.
- [ ] **(later)** Invoice and statement PDFs: header logo, footer legal entity, file name, PDF metadata author/title, email subject line.
- [ ] **(later)** CSV/Excel export headers or file names that include the brand.
- [ ] Regenerate `docs/screenshots/` and review the ones that show the wordmark.

## 8. Distribution (later)

- [ ] App-store display names and subtitles: Apple App Store, Google Play, Microsoft Store. Keep bundle identifiers stable so installs update in place.
- [ ] PWA install name and icons.
- [ ] Social handles (X, Instagram, LinkedIn, TikTok, YouTube) and the domains/handles they point at.
- [ ] GitHub org/repo name, npm package names, Docker image names, CLI binary name.
- [ ] Support desk, status page, analytics property, error-tracking project, uptime monitors.
- [ ] Any marketplace or directory listings that carry the old name.

## 9. Cutover order

1. Name decision and trademark clearance; buy domains.
2. DNS and TLS on the new domain; old domain parked with a redirect plan.
3. Email: mailboxes, SPF, DKIM, DMARC; send test mail and confirm alignment.
4. Deploy with the new env values and the updated `src/lib/brand.ts`; verify the guard passes.
5. Add new OAuth callbacks and Paddle webhook alongside the old ones; verify sign-in and a webhook delivery.
6. Publish legal pages under the new entity and link them from checkout.
7. Turn on 301 redirects from the old domain.
8. Regenerate screenshots and docs; update listings.
9. After ~30 days of clean logs, remove the old callbacks, old sender domain and old DNS records.
10. Keep the old domain registered and redirecting.

## 10. Verification

- [ ] `bun run test:brand` passes; `bun run build` succeeds.
- [ ] Search the repo for the old name (including `docs/`, `.env` values and the hosting dashboard).
- [ ] Search the database and stored templates for old-name strings before cutover.
- [ ] Send a real email to Gmail and Outlook; inspect `Authentication-Results`.
- [ ] Complete a sign-in round trip on the new origin (redirect URI, cookie, callback, sign-out).
- [ ] Deliver a Paddle webhook to the new URL and confirm the signature check passes.
- [ ] Render one invoice PDF and one invoice email end to end.
- [ ] Check the OG preview and favicon in a fresh browser profile.
- [ ] Confirm the old domain 301s to the equivalent path on the new one.

> Git history keeps the old names forever. Do not rewrite it; record the rename in
> `docs/PROGRESS.md` and move on.
