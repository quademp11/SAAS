/**
 * Server-side environment assertions.
 *
 * Called at startup through src/instrumentation.ts and by the API handlers that
 * need the database. Development throws nothing: the brand falls back to
 * example.com placeholders and the database URL defaults to a local server.
 */

import { productionBrandEnvProblems } from "@/lib/brand-env";
import { settingsProblems } from "./settings/resolve";

export class EnvironmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvironmentError";
  }
}

/** The synchronous half: what can be judged without touching the database. */
export function assertProductionEnvironment(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV !== "production") return;

  const problems = productionBrandEnvProblems(env as Record<string, string | undefined>);

  if (!env.DATABASE_URL?.trim()) {
    problems.push("DATABASE_URL is required in production");
  }

  if (problems.length > 0) {
    throw new EnvironmentError(`Refusing to start: ${problems.join("; ")}`);
  }
}

/**
 * The settings half: values may come from the database, so this is async and is
 * awaited once at startup by src/instrumentation.ts.
 *
 * Fail here rather than at the first queued message: a deployment with no real
 * email provider, or a secret that cannot be decrypted, must not silently drop
 * verification and reset emails.
 */
export async function assertProductionSettings(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (env.NODE_ENV !== "production") return;
  const problems = await settingsProblems({ env: env as Record<string, string | undefined> });
  if (problems.length > 0) {
    throw new EnvironmentError(`Refusing to start: ${problems.join("; ")}`);
  }
}

export function databaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = env.DATABASE_URL?.trim();
  if (url) return url;
  if (env.NODE_ENV === "production") {
    throw new EnvironmentError("DATABASE_URL is required in production");
  }
  return "postgres://app_user@127.0.0.1:5432/saas_dev";
}
