/**
 * The provider interface and provider selection.
 *
 * Today exactly one provider exists — the file outbox — because there is no
 * email account, API key or verified sending domain yet. A real adapter plugs
 * in by implementing `EmailProvider`, registering it in `realProviders` below,
 * and being selected with EMAIL_PROVIDER. See ./providers/README.md.
 */

import type { OutgoingEmail } from "./types";
import { outboxDir, outboxProvider } from "./outbox";

export type EmailProvider = {
  /** Matches EMAIL_PROVIDER. */
  name: string;
  /** Deliver one message. Throw on failure so the queue can retry. */
  send(message: OutgoingEmail): Promise<void>;
};

/**
 * Providers that really deliver mail. Intentionally empty until a sending
 * domain is verified; when one is added, this is the only line that changes.
 */
export const realProviders: Record<string, EmailProvider> = {};

/** Every selectable provider, sandbox included. */
export const emailProviders: Record<string, EmailProvider> = {
  outbox: outboxProvider,
  ...realProviders,
};

export function emailProviderName(env: NodeJS.ProcessEnv = process.env): string {
  return (env.EMAIL_PROVIDER?.trim() || "outbox").toLowerCase();
}

export function emailProvider(env: NodeJS.ProcessEnv = process.env): EmailProvider {
  const name = emailProviderName(env);
  const found = emailProviders[name];
  if (!found) {
    throw new Error(
      `EMAIL_PROVIDER "${name}" is not a known provider; expected one of: ${Object.keys(emailProviders).join(", ")}`,
    );
  }
  return found;
}

/**
 * Problems that must stop a production server from starting.
 *
 * A production deployment must name a provider that really delivers mail. The
 * file outbox is allowed only when a sandbox is declared explicitly
 * (EMAIL_SANDBOX=1) *and* it has a directory to write to — that writes mail to
 * disk where it can be read, rather than silently dropping it.
 */
export function emailProviderProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  if (env.NODE_ENV !== "production") return [];

  const problems: string[] = [];
  const name = emailProviderName(env);

  if (!env.EMAIL_PROVIDER?.trim()) {
    problems.push("EMAIL_PROVIDER is required in production");
  } else if (!realProviders[name]) {
    const sandbox = name === "outbox" && env.EMAIL_SANDBOX === "1" && outboxDir(env);
    if (!sandbox) {
      problems.push(
        `EMAIL_PROVIDER "${name}" cannot deliver mail in production (no real provider exists yet); set a real provider, or declare EMAIL_SANDBOX=1 with EMAIL_OUTBOX_DIR for a sandbox deployment`,
      );
    }
  }

  if (!env.EMAIL_CRON_SECRET?.trim()) {
    problems.push("EMAIL_CRON_SECRET is required in production");
  }

  return problems;
}
