/**
 * Server-side environment assertions.
 *
 * The synchronous checks live in ./env-check.ts, which has no database imports
 * and can be loaded by the instrumentation hook. The settings check needs the
 * database, so it runs on the first database use (`src/server/database.ts`).
 */

import { settingsProblems } from "./settings/resolve";

export { assertProductionEnvironment, databaseUrl, EnvironmentError } from "./env-check";

/**
 * The settings half: values may come from the database, so this is async.
 *
 * Fail here rather than at the first queued message: a deployment with no real
 * email provider, or a secret that cannot be decrypted, must not silently drop
 * verification and reset emails.
 */
export async function assertProductionSettings(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (env.NODE_ENV !== "production") return;
  const problems = await settingsProblems({ env: env as Record<string, string | undefined> });
  if (problems.length > 0) {
    const { EnvironmentError } = await import("./env-check");
    throw new EnvironmentError(`Refusing to start: ${problems.join("; ")}`);
  }
}
