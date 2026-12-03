/**
 * Read `.env.local` (written by `bun run dev:db`) for local scripts.
 *
 * Next.js loads this file itself, but standalone Bun scripts do not. Values
 * already present in the environment win, so CI is unaffected and an explicit
 * `EMAIL_OUTBOX_DIR=... bun run test:auth-e2e` still overrides the file.
 *
 * This is a tiny KEY=value reader, not a general dotenv implementation.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";

export async function loadLocalEnv(file = path.join(process.cwd(), ".env.local")) {
  let text;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return;
  }

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const equals = line.indexOf("=");
    if (equals <= 0) continue;
    const key = line.slice(0, equals).trim();
    let value = line.slice(equals + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}
