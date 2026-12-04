/**
 * SETTINGS_ENCRYPTION_KEY helpers.
 *
 *   bun run settings:keygen   generate a key (prints it once, to stdout)
 *   bun run settings:check    verify the configured key ring without a database
 *
 * The key is read only from the environment. It is never written to a file in
 * this repo, never stored in the database, and never logged by the app. If it is
 * lost, every stored secret must be entered again — the settings values
 * themselves survive, only the secrets (currently the email API key) are gone.
 *
 * Rotation, in order:
 *   1. Generate a new key with `settings:keygen`.
 *   2. Put the old key in SETTINGS_ENCRYPTION_KEY_PREVIOUS and the new key in
 *      SETTINGS_ENCRYPTION_KEY, then redeploy/restart.
 *   3. Run `bun run settings:rotate` once. It rewrites every secret with the
 *      new key and prints counts only.
 *   4. Remove SETTINGS_ENCRYPTION_KEY_PREVIOUS and redeploy.
 *   5. Run `bun run settings:check` again; it fails if any stored secret is
 *      still encrypted with a key that is no longer configured.
 */

import { randomBytes } from "node:crypto";
import { ENCRYPTION_KEY_ENV, PREVIOUS_KEY_ENV, keyRing, keyRingProblems } from "../src/server/settings/crypto.ts";

const command = process.argv[2] ?? "--help";
const env = process.env;

if (command === "--generate") {
  const key = randomBytes(32).toString("base64");
  console.log(key);
  console.error(
    "\nWrite that value straight into the host's secret store as " +
      `${ENCRYPTION_KEY_ENV} and keep an offline copy. It is not recoverable from ` +
      "the database. Do not commit it, do not paste it into a ticket or a chat, and " +
      "do not keep it in a file in this repository.",
  );
  process.exit(0);
}

if (command === "--check") {
  const problems = keyRingProblems(env);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`FAIL ${problem}`);
    process.exit(1);
  }
  const ring = keyRing(env);
  console.log(`settings key ring: current key ${ring?.current.id ?? "(none)"}`);
  if (ring?.previous) console.log(`  previous key ${ring.previous.id} (rotation in progress)`);
  process.exit(0);
}

console.error("usage: bun scripts/settings-key.mjs --generate | --check");
process.exit(1);
