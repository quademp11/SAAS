/**
 * Brand environment contract, shared by the app and the build checks.
 *
 * Values are read literally in `brand.ts` (so Next can inline the
 * NEXT_PUBLIC_* ones into the client bundle). This module only owns the
 * variable names, the production requirement and the placeholder sentinel.
 */

export const BRAND_ENV_KEYS = [
  "NEXT_PUBLIC_BRAND_DOMAIN",
  "NEXT_PUBLIC_SUPPORT_EMAIL",
  "NEXT_PUBLIC_EMAIL_FROM",
  "NEXT_PUBLIC_APP_URL",
  "NEXT_PUBLIC_LEGAL_ENTITY",
  "AUTH_CALLBACK_URL",
  "PADDLE_WEBHOOK_URL",
] as const;

export type BrandEnvKey = (typeof BRAND_ENV_KEYS)[number];

/** Shown on legal pages until a real entity is configured. */
export const PLACEHOLDER_LEGAL_ENTITY = "Example Company (placeholder)";

export function missingBrandEnv(env: Record<string, string | undefined>): BrandEnvKey[] {
  return BRAND_ENV_KEYS.filter((key) => !env[key]?.trim());
}

export function isPlaceholderLegalEntity(value: string | undefined): boolean {
  const trimmed = value?.trim();
  if (!trimmed) return true;
  return trimmed.toLowerCase() === PLACEHOLDER_LEGAL_ENTITY.toLowerCase();
}

/**
 * Problems that must stop a production build or a production start.
 * Empty array means the environment is deployable.
 */
export function productionBrandEnvProblems(env: Record<string, string | undefined>): string[] {
  const missing = missingBrandEnv(env);
  const problems = missing.map((key) => `${key} is required in production but is missing or empty`);

  if (!missing.includes("NEXT_PUBLIC_LEGAL_ENTITY") && isPlaceholderLegalEntity(env.NEXT_PUBLIC_LEGAL_ENTITY)) {
    problems.push(
      `NEXT_PUBLIC_LEGAL_ENTITY is still the placeholder "${PLACEHOLDER_LEGAL_ENTITY}"; set the registered entity before a production build`,
    );
  }

  return problems;
}
