/**
 * The synchronous part of the environment contract, in a module with no
 * database imports.
 *
 * `src/instrumentation.ts` uses this at startup. Next compiles the
 * instrumentation hook for the edge runtime as well, so anything it imports
 * must stay free of Node-only modules: `pg` needs `fs`, and importing it here
 * made the whole dev server answer 500 with "Can't resolve 'fs'".
 *
 * The database-backed settings check stays in ./env.ts and runs on the first
 * database use instead (see ./database.ts).
 */

import { productionBrandEnvProblems } from "@/lib/brand-env";

export class EnvironmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvironmentError";
  }
}

/** What can be judged without touching the database. */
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

export function databaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = env.DATABASE_URL?.trim();
  if (url) return url;
  if (env.NODE_ENV === "production") {
    throw new EnvironmentError("DATABASE_URL is required in production");
  }
  return "postgres://app_user@127.0.0.1:5432/saas_dev";
}
