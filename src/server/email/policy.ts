/**
 * Email provider policy. Which provider is selected is a platform setting, so
 * this module judges a resolved configuration rather than reading the
 * environment itself; see ./config.ts (step 2) and ./provider.ts.
 *
 * It stays free of filesystem and database imports: the startup environment
 * check and the tests import it, and it must not drag a driver in.
 */

import type { EmailProvider } from "./types";

/**
 * Providers that really deliver mail. Intentionally empty until a sending
 * domain is verified. Adding an adapter registers it here; it is the only line
 * that changes.
 */
export const realProviders: Record<string, EmailProvider> = {};

/** The configuration the provider selection and the startup checks judge. */
export type EmailConfig = {
  provider: string;
  sandbox: boolean;
  outboxDir: string;
  apiKeyPresent: boolean;
};

/**
 * Problems that must stop a production server from starting.
 *
 * A production deployment must name a provider that really delivers mail. The
 * file outbox is allowed only when a sandbox is declared explicitly
 * (EMAIL_SANDBOX=1) *and* it has a directory to write to — that writes mail to
 * disk where it can be read, rather than silently dropping it.
 */
export function emailConfigProblems(
  config: EmailConfig,
  env: Record<string, string | undefined> = process.env,
): string[] {
  if (env.NODE_ENV !== "production") return [];

  const problems: string[] = [];
  const name = config.provider.trim().toLowerCase();
  const sandboxDir = config.outboxDir && config.outboxDir !== "/dev/null" ? config.outboxDir : null;

  if (!name) {
    problems.push("email.provider is required in production");
  } else if (!realProviders[name]) {
    const sandbox = name === "outbox" && config.sandbox && sandboxDir;
    if (!sandbox) {
      problems.push(
        `email.provider "${name}" cannot deliver mail in production (no real provider exists yet); set a real provider, or enable email.sandbox with email.outbox_dir for a sandbox deployment`,
      );
    }
  }

  if (!env.EMAIL_CRON_SECRET?.trim()) {
    problems.push("EMAIL_CRON_SECRET is required in production");
  }

  return problems;
}
