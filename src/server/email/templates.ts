/**
 * The two transactional email templates.
 *
 * Brand values arrive as a `BrandView` resolved on the server from platform
 * settings (database, then environment, then default), so an operator can change
 * the support address or the app URL without a deploy. Nothing here spells the
 * brand out: the name comes from the same place the rest of the app gets it.
 *
 * The view is optional so a caller that has no database (a script or a unit
 * test) still gets the build-time values, exactly as before.
 */

import { brand } from "@/lib/brand";
import type { BrandView } from "@/server/settings/resolve";
import { escapeHtml } from "./render";
import type { RenderedEmail } from "./types";

/** The subset of the brand these templates render. */
export type EmailBrand = Pick<BrandView, "name" | "supportEmail" | "appUrl">;

/** Build-time values, used only when no resolved view is supplied. */
export function staticEmailBrand(): EmailBrand {
  return { name: brand.name, supportEmail: brand.supportEmail, appUrl: brand.urls.app };
}

/** Build an absolute link on the app origin. */
function appLink(pathname: string, token: string, view: EmailBrand): string {
  const url = new URL(pathname, view.appUrl);
  url.searchParams.set("token", token);
  return url.toString();
}

/** Shared frame: one white card on a light page, readable in any mail client. */
function layout(title: string, bodyHtml: string, view: EmailBrand): string {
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
    `<p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #e5e7eb;font-size:13px;line-height:1.5;color:#9ca3af">${escapeHtml(view.name)} &middot; ${escapeHtml(view.supportEmail)}</p>`,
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
export function verificationEmail(
  token: string,
  name: string,
  view: EmailBrand = staticEmailBrand(),
): RenderedEmail {
  const link = appLink("/verify-email", token, view);
  const subject = `Confirm your ${view.name} account`;

  return {
    template: "verification",
    subject,
    text: [
      `Hi ${name},`,
      "",
      `Thanks for signing up for ${view.name}. Confirm your email address by opening this link:`,
      "",
      link,
      "",
      "The link expires in 24 hours. If you did not sign up, you can ignore this message.",
      "",
      `${view.name} · ${view.supportEmail}`,
    ].join("\n"),
    html: layout(
      subject,
      [
        paragraph(`Hi ${name},`),
        paragraph(`Thanks for signing up for ${view.name}. Confirm your email address to finish.`),
        button(link, "Confirm email address"),
        muted("The link expires in 24 hours. If you did not sign up, you can ignore this message."),
      ].join("\n"),
      view,
    ),
  };
}

/**
 * "Your invoice" — sent from the invoice screen. It carries a revocable public
 * link; the PDF is not attached, so a bounced mailbox cannot leak the document
 * to someone else.
 */
export function invoiceEmail(
  input: { to: string; businessName: string; number: string; total: string; link: string },
  view: EmailBrand = staticEmailBrand(),
): RenderedEmail {
  const subject = `Invoice ${input.number} from ${input.businessName}`;
  return {
    template: "invoice",
    subject,
    text: [
      `Hello,`,
      "",
      `${input.businessName} sent you invoice ${input.number} for ${input.total}.`,
      `Open it here: ${input.link}`,
      "",
      "The business can stop this link at any time.",
      "",
      `${view.name} · ${view.supportEmail}`,
    ].join("\n"),
    html: layout(
      subject,
      [
        paragraph(`Hello,`),
        paragraph(`${input.businessName} sent you invoice ${input.number} for ${input.total}.`),
        button(input.link, "Open the invoice"),
        muted("The business can stop this link at any time. Reply to the business if something looks wrong."),
      ].join("\n"),
      view,
    ),
  };
}

/**
 * "A reminder about your account" — queued from the customer ledger. The body is
 * built by the ledger so the WhatsApp draft and the email say the same thing.
 */
export function reminderEmail(
  input: { businessName: string; amount: string; text: string },
  view: EmailBrand = staticEmailBrand(),
): RenderedEmail {
  const subject = `A reminder from ${input.businessName}`;
  return {
    template: "reminder",
    subject,
    text: [input.text, "", `${view.name} · ${view.supportEmail}`].join("\n"),
    html: layout(
      subject,
      [paragraph(input.text), muted(`This message was sent by ${input.businessName}.`)].join("\n"),
      view,
    ),
  };
}

/** "Choose a new password" — sent by the forgot-password form. */
export function resetEmail(token: string, name: string, view: EmailBrand = staticEmailBrand()): RenderedEmail {
  const link = appLink("/reset-password", token, view);
  const subject = `Reset your ${view.name} password`;

  return {
    template: "reset",
    subject,
    text: [
      `Hi ${name},`,
      "",
      `Someone asked to reset the password for your ${view.name} account. Choose a new one here:`,
      "",
      link,
      "",
      "The link expires in 30 minutes. If you did not ask for this, ignore this message — your password will not change.",
      "",
      `${view.name} · ${view.supportEmail}`,
    ].join("\n"),
    html: layout(
      subject,
      [
        paragraph(`Hi ${name},`),
        paragraph(`Someone asked to reset the password for your ${view.name} account.`),
        button(link, "Choose a new password"),
        muted(
          "The link expires in 30 minutes. If you did not ask for this, ignore this message — your password will not change.",
        ),
      ].join("\n"),
      view,
    ),
  };
}
