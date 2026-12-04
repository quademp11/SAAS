/**
 * Check buttons. A check is evidence at a moment, recorded in
 * platform_setting_checks, and a dangerous setting cannot be published without a
 * recent pass.
 *
 * The network check takes its `fetch` as a parameter so tests never leave the
 * machine, and so a check can never be "passed" by a mock that was not asked for.
 */

import { senderDomain, type CheckKind } from "./registry";

export type CheckOutcome = { ok: boolean; detail: string };

export type BrandUrls = {
  appUrl: string;
  authCallbackUrl: string;
  paddleWebhookUrl: string;
};

/** Treat any answer below 500 as "the host is there and speaking HTTP". */
function reachableDetail(label: string, outcome: Response | Error): { label: string; ok: boolean; detail: string } {
  if (outcome instanceof Error) return { label, ok: false, detail: `${outcome.name}: ${outcome.message}` };
  return {
    label,
    ok: outcome.status < 500,
    detail: `HTTP ${outcome.status}`,
  };
}

async function head(url: string, fetchImpl: typeof fetch, timeoutMs = 5000): Promise<Response | Error> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { method: "HEAD", redirect: "manual", signal: controller.signal });
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  } finally {
    clearTimeout(timer);
  }
}

export async function checkBrandUrls(
  urls: BrandUrls,
  fetchImpl: typeof fetch = fetch,
): Promise<CheckOutcome> {
  const targets: [string, string][] = [
    ["app", urls.appUrl],
    ["auth callback", urls.authCallbackUrl],
    ["paddle webhook", urls.paddleWebhookUrl],
  ];
  const results = await Promise.all(
    targets.map(async ([label, url]) => reachableDetail(label, await head(url, fetchImpl))),
  );
  const failed = results.filter((result) => !result.ok);
  return {
    ok: failed.length === 0,
    detail: results.map((result) => `${result.label}: ${result.detail}`).join("; "),
  };
}

export type SenderDomainInput = {
  from: string;
  provider: string;
  apiKeyPresent: boolean;
};

/**
 * Without a provider that can be asked, the honest answer is "not verified",
 * not a pass: outbox cannot prove a sending domain.
 */
export function checkSenderDomain(input: SenderDomainInput): CheckOutcome {
  const domain = senderDomain(input.from);
  if (!domain) return { ok: false, detail: "the From header has no parseable domain" };
  if (input.provider === "outbox") {
    return { ok: false, detail: `outbox cannot verify ${domain}; a real provider is required` };
  }
  if (!input.apiKeyPresent) {
    return { ok: false, detail: `no ${input.provider} API key is stored, so ${domain} cannot be verified` };
  }
  return { ok: true, detail: `${domain} is configured for ${input.provider}; confirm it is verified in the provider` };
}

export type ProviderCredentialsInput = {
  provider: string;
  apiKeyPresent: boolean;
  sandbox: boolean;
  outboxDir: string;
};

export function checkProviderCredentials(input: ProviderCredentialsInput): CheckOutcome {
  if (input.provider === "outbox") {
    if (input.sandbox && input.outboxDir && input.outboxDir !== "/dev/null") {
      return { ok: true, detail: `sandbox outbox writes to ${input.outboxDir}` };
    }
    return { ok: false, detail: "outbox needs sandbox enabled and a writable directory" };
  }
  if (!input.apiKeyPresent) return { ok: false, detail: `no ${input.provider} API key is stored` };
  return { ok: true, detail: `${input.provider} has an API key; the provider was not contacted by this check` };
}

/** Dispatch used by the step-3 API. Detail never includes a key value. */
export async function runCheck(
  kind: CheckKind,
  input: { urls?: BrandUrls; sender?: SenderDomainInput; credentials?: ProviderCredentialsInput },
): Promise<CheckOutcome> {
  switch (kind) {
    case "brand.urls_reachable":
      return input.urls ? checkBrandUrls(input.urls) : { ok: false, detail: "no URLs to check" };
    case "email.sender_domain":
      return input.sender ? checkSenderDomain(input.sender) : { ok: false, detail: "no sender configured" };
    case "email.provider_credentials":
      return input.credentials
        ? checkProviderCredentials(input.credentials)
        : { ok: false, detail: "no provider configured" };
  }
}
