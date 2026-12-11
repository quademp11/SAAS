/**
 * The startup check on the Node.js runtime only.
 *
 * In production a missing brand variable, a database URL, an email provider
 * that cannot deliver, or a secret that cannot be decrypted stops the process
 * before the server answers a request. `register` must complete before Next is
 * ready, so the settings check (which reads the database) is awaited here.
 *
 * `next build` runs this module in its prerender workers. A build has no
 * database and often no secrets; the checks belong to a running server, and
 * gating them here is why a clean CI build (no .env.local) prerenders the
 * static brand pages instead of dying on the missing encryption key.
 */
export async function registerNode(): Promise<void> {
  if (process.env.NODE_ENV !== "production") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const { assertProductionEnvironment, assertProductionSettings } = await import("./server/env");
  assertProductionEnvironment();
  await assertProductionSettings();

  const { proxyTrustProblems } = await import("./server/http");
  for (const warning of proxyTrustProblems()) console.warn(`startup warning: ${warning}`);
}
