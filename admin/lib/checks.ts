import { outboxProvider } from "@shared/server/email/outbox";
import { runCheck } from "@shared/server/settings/checks";
import type { CheckKind, SettingKey } from "@shared/server/settings/registry";
import type { AdminActor } from "@shared/server/settings/store";
import { emailRuntime, recordSettingCheck, senderDomainOf, settingDetail } from "./settings";
import { resolveSetting } from "@shared/server/settings/resolve";
import { adminDb } from "./db";

export type CheckResult = { ok: boolean; detail: string };

/**
 * The three URL settings share one check, recorded against each setting so a
 * dangerous publish can see a recent pass for its own key.
 */
export async function checkUrls(actor: AdminActor): Promise<CheckResult> {
  const [appUrl, authCallbackUrl, webhook] = await Promise.all([
    resolveSetting("brand.app_url", { db: adminDb, env: process.env, cache: false }),
    resolveSetting("brand.auth_callback_url", { db: adminDb, env: process.env, cache: false }),
    resolveSetting("brand.paddle_webhook_url", { db: adminDb, env: process.env, cache: false }),
  ]);
  const urls = {
    appUrl: String(appUrl.value ?? ""),
    authCallbackUrl: String(authCallbackUrl.value ?? ""),
    paddleWebhookUrl: String(webhook.value ?? ""),
  };
  if (!urls.appUrl || !urls.authCallbackUrl || !urls.paddleWebhookUrl) {
    return { ok: false, detail: "Every URL must be set before it can be checked" };
  }

  const outcome = await runCheck("brand.urls_reachable", { urls });
  for (const key of ["brand.app_url", "brand.auth_callback_url", "brand.paddle_webhook_url"] as const) {
    await recordSettingCheck(actor, { key, kind: "brand.urls_reachable", ...outcome });
  }
  return outcome;
}

/**
 * The sender-domain check has no network access to a provider in this build, so
 * it records the honest answer: outbox cannot verify a domain. It is read-only
 * evidence, not a Go-live pass.
 */
export async function checkSender(actor: AdminActor): Promise<CheckResult> {
  const config = await emailRuntime();
  const outcome = await runCheck("email.sender_domain", {
    sender: {
      from: config.emailFrom,
      provider: config.provider,
      apiKeyPresent: config.apiKeyPresent,
    },
  });
  await recordSettingCheck(actor, { key: "brand.email_from", kind: "email.sender_domain", ...outcome });
  return outcome;
}

export async function providerCredentialCheck(actor: AdminActor): Promise<CheckResult> {
  const config = await emailRuntime();
  const outcome = await runCheck("email.provider_credentials", {
    credentials: {
      provider: config.provider,
      apiKeyPresent: config.apiKeyPresent,
      sandbox: config.sandbox,
      outboxDir: config.outboxDir,
    },
  });
  await recordSettingCheck(actor, { key: "email.provider", kind: "email.provider_credentials", ...outcome });
  return outcome;
}

/**
 * Send one real message through the configured provider. Only the outbox can be
 * exercised from here today; a real provider is refused rather than claimed.
 */
export async function sendTestEmail(actor: AdminActor, to: string): Promise<CheckResult> {
  let config;
  try {
    config = await emailRuntime();
  } catch (error) {
    const outcome = {
      ok: false,
      detail: `The email configuration cannot resolve: ${error instanceof Error ? error.message : String(error)}`,
    };
    await recordSettingCheck(actor, { key: "email.provider", kind: "email.provider_credentials", ...outcome });
    return outcome;
  }
  if (config.provider !== "outbox") {
    const outcome = {
      ok: false,
      detail: `${config.provider} is not contacted by the admin app in this build; use the provider's own dashboard`,
    };
    await recordSettingCheck(actor, { key: "email.provider", kind: "email.provider_credentials", ...outcome });
    return outcome;
  }

  const domain = senderDomainOf(config.emailFrom);
  try {
    await outboxProvider.send({
      to,
      template: "verification",
      subject: `Test email from the admin app (${domain || "no sender domain"})`,
      text: `This is a test message written by the admin app to the file outbox.\nFrom: ${config.emailFrom}\nSent: ${new Date().toISOString()}\n`,
      html: `<p>This is a test message written by the admin app to the file outbox.</p><p>From: ${config.emailFrom}</p>`,
    });
    const outcome = { ok: true, detail: `Wrote a test message for ${to} to ${config.outboxDir}` };
    await recordSettingCheck(actor, { key: "email.provider", kind: "email.provider_credentials", ...outcome });
    return outcome;
  } catch (error) {
    const outcome = {
      ok: false,
      detail: `The outbox could not write: ${error instanceof Error ? error.message : String(error)}`,
    };
    await recordSettingCheck(actor, { key: "email.provider", kind: "email.provider_credentials", ...outcome });
    return outcome;
  }
}

export async function detailForCheck(actor: AdminActor, key: SettingKey) {
  return settingDetail(actor, key);
}

export type { CheckKind };
