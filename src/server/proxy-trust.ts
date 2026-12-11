/**
 * Proxy trust, in a module with no imports at all.
 *
 * `src/instrumentation.ts` reads this at startup. It must not pull in the
 * database: Next compiles the instrumentation hook for the edge runtime too,
 * and `pg` needs Node's `fs`, which does not exist there.
 */

/** Whether the host in front of the app is a proxy we control. */
export function trustProxy(env: Record<string, string | undefined> = process.env): boolean {
  const value = env.TRUSTED_PROXY?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes" || value === "on";
}

/**
 * Startup warnings about proxy trust. A production server with TRUSTED_PROXY off
 * has no client address at all, so per-IP rate limiting is blind — either there
 * is no proxy and nobody can be told apart, or a proxy exists and every request
 * looks like the proxy. Say so once at startup rather than discovering it later.
 */
export function proxyTrustProblems(env: Record<string, string | undefined> = process.env): string[] {
  if (env.NODE_ENV !== "production") return [];
  if (trustProxy(env)) return [];
  return [
    "TRUSTED_PROXY is off: clientIp is null, so per-IP rate limiting is blind. " +
      "Set it (e.g. TRUSTED_PROXY=1) when a proxy you control terminates TLS in front of the app; " +
      "leave it off only when the app is not reachable from the internet directly.",
  ];
}
