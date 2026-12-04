/**
 * Provider selection.
 *
 * Today exactly one provider exists — the file outbox — because there is no
 * email account, API key or verified sending domain yet. A real adapter plugs
 * in by implementing `EmailProvider`, registering it in `realProviders`
 * (./policy.ts), and being selected by the `email.provider` platform setting.
 * See ./providers/README.md.
 *
 * The sandbox writer is imported lazily: it reads the filesystem, and this
 * module is reachable from the cron worker, which must not drag `node:fs` into
 * every server bundle.
 */

import { resolveEmailConfig, type EmailRuntimeConfig } from "../settings/resolve";
import { emailConfigProblems, realProviders, type EmailConfig } from "./policy";
import type { EmailProvider } from "./types";

export { emailConfigProblems, realProviders } from "./policy";
export type { EmailConfig } from "./policy";
export type { EmailProvider } from "./types";

/** Resolve the selected provider, or explain why there is none. */
export async function emailProvider(config?: EmailConfig | EmailRuntimeConfig): Promise<EmailProvider> {
  const resolved = config ?? (await resolveEmailConfig());
  const name = resolved.provider.trim().toLowerCase();
  const real = realProviders[name];
  if (real) return real;

  if (name === "outbox") {
    const { outboxProvider } = await import("./outbox");
    return outboxProvider;
  }

  const known = ["outbox", ...Object.keys(realProviders)].join(", ");
  throw new Error(`email.provider "${name}" is not a known provider; expected one of: ${known}`);
}
