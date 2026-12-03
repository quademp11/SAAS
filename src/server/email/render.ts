/**
 * Small rendering helpers shared by the email templates. Nothing here touches
 * the brand, the database or the filesystem.
 */

/** Escape a value for interpolation into HTML text or an attribute. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * A human greeting derived from an email address ("amira.k@example.com" →
 * "Amira K"). Never the full address, which the templates already show as the
 * recipient.
 */
export function nameFromEmail(email: string): string {
  const [local] = email.split("@");
  const words = (local ?? "")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "there";
  return words
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}
