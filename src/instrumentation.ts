/**
 * Runs once when the server starts. In production a missing brand variable, a
 * database URL, an email provider that cannot deliver, or a secret that cannot be
 * decrypted stops the process here rather than failing on the first request.
 *
 * Platform settings may live in the database, so the full check awaits a read.
 * A database that cannot be read is not fatal at this point — the environment
 * fallbacks are a legitimate bootstrap — but the warning says so.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV !== "production") return;
  // `next build` runs this module in its prerender workers. A build has no
  // database and often no secrets; the checks belong to a running server, and
  // gating them here is why a clean CI build (no .env.local) prerenders the
  // static brand pages instead of dying on the missing encryption key.
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const { assertProductionEnvironment, assertProductionSettings } = await import("./server/env");
  assertProductionEnvironment();
  await assertProductionSettings();

  const { proxyTrustProblems } = await import("./server/http");
  for (const warning of proxyTrustProblems()) console.warn(`startup warning: ${warning}`);
}
