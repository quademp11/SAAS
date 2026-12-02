/**
 * The one place the brand is defined.
 *
 * "Growza" is a working name pending domain and trademark checks — see
 * docs/design-notes.md §2.7. Nothing else in the app should spell the brand
 * out: read it from `brand` or through `t()` so a future rename is one edit.
 */

export const brand = {
  name: "Growza",
  tagline: "Sales, udhaar and stock in one calm place.",
  logo: {
    /** No final asset yet: BrandMark draws this placeholder on the accent tile. */
    placeholder: "Two rising ledger rules",
  },
  /** Placeholders — neither is registered, purchased or monitored. */
  domain: "growza.app",
  supportEmail: "support@growza.app",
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
