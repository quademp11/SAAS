/**
 * Production environment gate.
 *
 * `bun run build` runs this in production mode, and the server runs the same
 * check at startup (src/server/env.ts). A missing variable, or a legal entity
 * that is still the placeholder, stops the build with a readable list.
 *
 * Run with no flag to check the current NODE_ENV; `--production` forces the
 * production rules (that is what the build script uses).
 */

import { BRAND_ENV_KEYS, PLACEHOLDER_LEGAL_ENTITY, missingBrandEnv, productionBrandEnvProblems } from "../src/lib/brand-env.ts";

const forceProduction = process.argv.includes("--production");
const production = forceProduction || process.env.NODE_ENV === "production";

if (!production) {
  console.log("env check: development — brand values fall back to example.com placeholders.");
  process.exit(0);
}

const problems = productionBrandEnvProblems(process.env);

if (problems.length > 0) {
  console.error("\nProduction environment is incomplete:\n");
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error("\nRequired variables:");
  for (const key of BRAND_ENV_KEYS) console.error(`  ${key}`);
  console.error(`\nA legal entity equal to "${PLACEHOLDER_LEGAL_ENTITY}" is refused on purpose.`);
  console.error("Copy .env.example to .env.local for local production builds, or set these in the host.\n");
  process.exit(1);
}

const missingOptional = missingBrandEnv(process.env);
if (missingOptional.length > 0) {
  console.error(`env check: unexpected missing values: ${missingOptional.join(", ")}`);
  process.exit(1);
}

console.log("env check: production brand environment is complete.");
