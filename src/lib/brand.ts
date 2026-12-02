/**
 * The one place the brand is defined.
 *
 * "Growza" is a working name pending domain and trademark checks — see
 * docs/design-notes.md §2.7 and docs/rebrand-checklist.md. Nothing else in the
 * app may spell the brand out: `bun run test:brand` fails the build if it does.
 *
 * Domain, sender address, auth/callback URL and Paddle webhook URL are
 * environment-backed (see .env.example), so pointing at a new domain is a
 * deploy change, not a code change. NEXT_PUBLIC_* values are inlined into the
 * browser bundle at build time; the others stay server-side.
 */

const NAME = "Growza";
const DEFAULT_DOMAIN = "growza.app";

function env(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallback;
}

const domain = env(process.env.NEXT_PUBLIC_BRAND_DOMAIN, DEFAULT_DOMAIN);

export const brand = {
  name: NAME,
  /** The entity on receipts, invoices and legal pages. Placeholder until registered. */
  legalName: env(process.env.NEXT_PUBLIC_LEGAL_ENTITY, `${NAME} Technologies`),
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
  /** Placeholder — not registered, not purchased. */
  domain,
  supportEmail: env(process.env.NEXT_PUBLIC_SUPPORT_EMAIL, `support@${domain}`),
  /** Transactional-email From header: `Name <address>`. Placeholder. */
  emailFrom: env(process.env.NEXT_PUBLIC_EMAIL_FROM, `${NAME} <no-reply@${domain}>`),
  urls: {
    app: env(process.env.NEXT_PUBLIC_APP_URL, `https://${domain}`),
    /** Server-side only: OAuth and email-verification callback. */
    authCallback: env(process.env.AUTH_CALLBACK_URL, `https://${domain}/api/auth/callback`),
    /** Server-side only: Paddle webhook endpoint. */
    paddleWebhook: env(process.env.PADDLE_WEBHOOK_URL, `https://${domain}/api/webhooks/paddle`),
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
} as const;

export type MessageKey = keyof typeof messages;

export function t(key: MessageKey): string {
  return messages[key];
}
