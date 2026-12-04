/**
 * The rule for where the development seed may run.
 *
 * `scripts/seed-dev.mjs` writes a known account with a known password, so it
 * must never touch anything but a developer's own loopback database. Keeping
 * the decision in one pure function lets it be tested without a database.
 */

const LOOPBACK = new Set(["127.0.0.1", "::1", "[::1]", "localhost"]);

export function isLoopbackHost(hostname) {
  if (!hostname) return false;
  const value = hostname.toLowerCase().replace(/\.$/, "");
  return LOOPBACK.has(value) || value.startsWith("127.");
}

/**
 * Returns a refusal message, or null when the seed may run.
 *
 * @param {{ nodeEnv?: string, databaseUrl?: string, allowRemote?: boolean }} input
 */
export function seedRefusal({ nodeEnv, databaseUrl, allowRemote = false }) {
  const url = databaseUrl?.trim();
  if (!url) return "DATABASE_URL is required (the app role, not the owner).";

  if (nodeEnv === "production") {
    return "Refusing to seed demo data with NODE_ENV=production.";
  }

  let hostname;
  try {
    hostname = new URL(url).hostname;
  } catch {
    return "DATABASE_URL is not a valid connection string.";
  }

  if (!isLoopbackHost(hostname) && !allowRemote) {
    return (
      `Refusing to seed demo data on a non-loopback database (${hostname}). ` +
      "Pass --allow-remote only if this really is a disposable development database."
    );
  }

  return null;
}
