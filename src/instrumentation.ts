/**
 * Runs once when the server starts. A missing brand variable or database URL
 * stops the process here rather than failing on the first request.
 *
 * This file must not import anything that reaches `pg`. Next compiles the
 * instrumentation hook for the edge runtime too, and `pg` needs Node's `fs`;
 * one such import made every `next dev` route answer 500. The database-backed
 * settings check therefore runs on the first database use instead.
 */

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV !== "production") return;
  // `next build` runs this module in its prerender workers. A build has no
  // database and often no secrets; the checks belong to a running server.
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const { assertProductionEnvironment } = await import("./server/env-check");
  assertProductionEnvironment();

  const { proxyTrustProblems } = await import("./server/proxy-trust");
  for (const warning of proxyTrustProblems()) console.warn(`startup warning: ${warning}`);
}
