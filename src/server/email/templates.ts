/**
 * The two transactional email templates. Every brand-bearing value comes from
 * `src/lib/brand.ts` — the product name, the sender, the support address and
 * the app URL. Nothing here spells the brand out, so the brand guard stays
 * clean and a rename needs no edit in this file.
 */

import { brand } from "@/lib/brand";
import { escapeHtml } from "./render";
import type { RenderedEmail } from "./types";

/** Build an absolute link on the app origin. */
function appLink(pathname: string, token: string): string {
  const url = new URL(pathname, brand.urls.app);
  url.searchParams.set("token", token);
  return url.toString();
}

/** Shared frame: one white card on a light page, readable in any mail client. */
function layout(title: string, bodyHtml: string): string {
  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    "</head>",
    '<body style="margin:0;padding:0;background:#f9fafb;color:#1f2937;font-family:system-ui,-apple-system,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f9fafb">',
    '<tr><td align="center" style="padding:48px 24px">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px">',
    '<tr><td style="padding:32px">',
    bodyHtml,
    `<p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #e5e7eb;font-size:13px;line-height:1.5;color:#9ca3af">${escapeHtml(brand.name)} &middot; ${escapeHtml(brand.supportEmail)}</p>`,
    "</td></tr>",
    "</table>",
    "</td></tr>",
    "</table>",
    "</body>",
    "</html>",
  ].join("\n");
}

function button(href: string, label: string): string {
  return `<p style="margin:0 0 24px"><a href="${escapeHtml(href)}" style="display:inline-block;background:#3b82f6;color:#ffffff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600">${escapeHtml(label)}</a></p>`;
}

function paragraph(text: string): string {
  return `<p style="margin:0 0 16px;font-size:15px;line-height:1.6">${escapeHtml(text)}</p>`;
}

function muted(text: string): string {
  return `<p style="margin:0 0 24px;font-size:14px;line-height:1.5;color:#6b7280">${escapeHtml(text)}</p>`;
}

/** "Confirm your address" — sent on signup and on verification resend. */
export function verificationEmail(token: string, name: string): RenderedEmail {
  const link = appLink("/verify-email", token);
  const subject = `Confirm your ${brand.name} account`;

  return {
    template: "verification",
    subject,
    text: [
      `Hi ${name},`,
      "",
      `Thanks for signing up for ${brand.name}. Confirm your email address by opening this link:`,
      "",
      link,
      "",
      "The link expires in 24 hours. If you did not sign up, you can ignore this message.",
      "",
      `${brand.name} · ${brand.supportEmail}`,
    ].join("\n"),
    html: layout(
      subject,
      [
        paragraph(`Hi ${name},`),
        paragraph(`Thanks for signing up for ${brand.name}. Confirm your email address to finish.`),
        button(link, "Confirm email address"),
        muted("The link expires in 24 hours. If you did not sign up, you can ignore this message."),
      ].join("\n"),
    ),
  };
}

/** "Choose a new password" — sent by the forgot-password form. */
export function resetEmail(token: string, name: string): RenderedEmail {
  const link = appLink("/reset-password", token);
  const subject = `Reset your ${brand.name} password`;

  return {
    template: "reset",
    subject,
    text: [
      `Hi ${name},`,
      "",
      `Someone asked to reset the password for your ${brand.name} account. Choose a new one here:`,
      "",
      link,
      "",
      "The link expires in 30 minutes. If you did not ask for this, ignore this message — your password will not change.",
      "",
      `${brand.name} · ${brand.supportEmail}`,
    ].join("\n"),
    html: layout(
      subject,
      [
        paragraph(`Hi ${name},`),
        paragraph(`Someone asked to reset the password for your ${brand.name} account.`),
        button(link, "Choose a new password"),
        muted(
          "The link expires in 30 minutes. If you did not ask for this, ignore this message — your password will not change.",
        ),
      ].join("\n"),
    ),
  };
}
