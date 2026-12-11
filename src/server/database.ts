import { pgDb, type Db } from "./db";
import { databaseUrl } from "./env-check";

/**
 * One pool per process. The connection string must use the app role
 * (app_user), which cannot bypass RLS; migrations use a separate DSN.
 */
let instance: Db | null = null;

/**
 * The database-backed part of the startup check (email provider, encrypted
 * secrets). It cannot run in the instrumentation hook without pulling `pg` into
 * the edge bundle, so it runs once here, on the first use of the database.
 * A failure is logged as a startup failure and the process exit code is set.
 */
let settingsChecked = false;

async function checkSettings(): Promise<void> {
  try {
    const { assertProductionSettings } = await import("./env");
    await assertProductionSettings();
  } catch (error) {
    console.error("startup settings check failed", error);
    process.exitCode = 1;
  }
}

export function database(): Db {
  if (!instance) {
    instance = pgDb({ connectionString: databaseUrl(), max: 10, application_name: "saas-app" });
  }
  if (!settingsChecked) {
    settingsChecked = true;
    if (process.env.NODE_ENV === "production") void checkSettings();
  }
  return instance;
}
