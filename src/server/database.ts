import { pgDb, type Db } from "./db";
import { databaseUrl } from "./env-check";

/**
 * One pool per process. The connection string must use the app role
 * (app_user), which cannot bypass RLS; migrations use a separate DSN.
 */
let instance: Db | null = null;

export function database(): Db {
  if (!instance) {
    instance = pgDb({ connectionString: databaseUrl(), max: 10, application_name: "saas-app" });
  }
  return instance;
}
