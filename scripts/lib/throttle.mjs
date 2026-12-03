/**
 * Clear auth throttle counters before a local browser run.
 *
 * The lockout check at the end of the auth journey locks this machine's IP for
 * 30 seconds, and signup has its own hourly cap. Both live in the database, so
 * a second run started straight away would fail at sign-in. Cleared only when
 * DATABASE_URL is available (local development, and any CI job that supplies
 * it); CI normally starts from a fresh database anyway.
 */

import { Client } from "pg";

export async function clearThrottle() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return;
  const client = new Client({ connectionString: url });
  try {
    await client.connect();
    await client.query("delete from auth_throttle");
    console.log("cleared auth throttle counters");
  } catch (error) {
    console.log(`could not clear throttle counters: ${error.message}`);
  } finally {
    await client.end().catch(() => {});
  }
}
