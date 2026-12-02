/**
 * The one place the brand is defined.
 *
 * "Growza" is a working name pending domain and trademark checks — see
 * docs/design-notes.md §2.7 and docs/rebrand-checklist.md. Nothing else in the
 * app may spell the brand out: `bun run test:brand` fails the build if it does.
 *
 * Domain, sender address, auth/callback URL and Paddle webhook URL come from
 * environment variables. In development they fall back to placeholders on
 * example.com; a production build or start refuses to run until all of them
 * are set (scripts/env-check.mjs and src/server/env.ts).
 */

import { PLACEHOLDER_LEGAL_ENTITY } from "./brand-env";

const NAME = "Growza";

/** Development-only placeholders. Never a real domain. */
const DEV_DOMAIN = "example.com";
const DEV = {
  appUrl: `https://${DEV_DOMAIN}`,
  authCallback: `https://${DEV_DOMAIN}/api/auth/callback`,
  paddleWebhook: `https://${DEV_DOMAIN}/api/webhooks/paddle`,
};

function env(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallback;
}

const domain = env(process.env.NEXT_PUBLIC_BRAND_DOMAIN, DEV_DOMAIN);

export const brand = {
  name: NAME,
  /** The entity on receipts, invoices and legal pages. Placeholder until set. */
  legalName: env(process.env.NEXT_PUBLIC_LEGAL_ENTITY, PLACEHOLDER_LEGAL_ENTITY),
  tagline: "Sales, udhaar and stock in one calm place.",
  logo: {
    /** No final asset yet: BrandMark draws this placeholder on the accent tile. */
    placeholder: "Two rising ledger rules",
  },
  colors: {
    /** Palette values live once, in src/app/globals.css. These are the brand roles. */
    accent: "var(--accent)",
    accentSoft: "var(--accent-soft)",
    secondary: "var(--teal)",
  },
  domain,
  supportEmail: env(process.env.NEXT_PUBLIC_SUPPORT_EMAIL, "support@example.com"),
  /** Transactional-email From header: `Name <address>`. */
  emailFrom: env(process.env.NEXT_PUBLIC_EMAIL_FROM, `${NAME} <no-reply@example.com>`),
  urls: {
    app: env(process.env.NEXT_PUBLIC_APP_URL, DEV.appUrl),
    /** Server-side only: OAuth and email-verification callback. */
    authCallback: env(process.env.AUTH_CALLBACK_URL, DEV.authCallback),
    /** Server-side only: Paddle webhook endpoint. */
    paddleWebhook: env(process.env.PADDLE_WEBHOOK_URL, DEV.paddleWebhook),
  },
} as const;

/** Brand-bearing copy as translation keys. */
export const messages = {
  "brand.name": brand.name,
  "brand.tagline": brand.tagline,
  "brand.logoPlaceholder": brand.logo.placeholder,
  "meta.title": `${brand.name} — business management prototype`,
  "meta.description":
    "Phase 0 design system and clickable prototype for an owner-first business management SaaS. Mock data only.",
  "footer.copyright": `© 2026 ${brand.name} · A prototype, not a live service.`,
  "footer.support": "Support",
  "legal.draft.title": "DRAFT, not for publication",
  "legal.draft.body":
    "These pages are a working draft. The legal entity is still a placeholder, so nothing here is a binding terms of service or privacy notice.",
  "legal.terms.title": "Terms of service",
  "legal.terms.updated": "Last updated: 2 December 2026",
  "legal.privacy.title": "Privacy notice",
  "legal.privacy.updated": "Last updated: 2 December 2026",
  "legal.entity.label": "Legal entity",
  "legal.support.label": "Contact",
  "legal.back": "Back to the prototype",
} as const;

export type MessageKey = keyof typeof messages;

export function t(key: MessageKey): string {
  return messages[key];
}
