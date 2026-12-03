/**
 * Email provider policy: which provider is selected, and whether that is
 * acceptable for a production server.
 *
 * This module is deliberately free of filesystem imports. The startup
 * environment check (`src/server/env.ts`, reached from `src/instrumentation.ts`)
 * imports it, and that module is bundled for both the Node and edge runtimes;
 * pulling `node:fs` in there breaks the development build.
 *
 * The provider implementations live in `provider.ts` (selection) and
 * `outbox.ts` (the sandbox writer).
 */

import type { EmailProvider } from "./types";

/**
 * Providers that really deliver mail. Intentionally empty until a sending
 * domain is verified. Adding an adapter registers it here; it is the only line
 * that changes.
 */
export const realProviders: Record<string, EmailProvider> = {};

export function emailProviderName(env: NodeJS.ProcessEnv = process.env): string {
  return (env.EMAIL_PROVIDER?.trim() || "outbox").toLowerCase();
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
  const dir = env.EMAIL_OUTBOX_DIR?.trim();
  const sandboxDir = dir && dir !== "/dev/null" ? dir : null;

  if (!env.EMAIL_PROVIDER?.trim()) {
    problems.push("EMAIL_PROVIDER is required in production");
  } else if (!realProviders[name]) {
    const sandbox = name === "outbox" && env.EMAIL_SANDBOX === "1" && sandboxDir;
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
