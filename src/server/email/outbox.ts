/**
 * The file outbox: a development and test provider that writes one JSON file
 * per message to EMAIL_OUTBOX_DIR instead of sending it. There is no network
 * call anywhere in this file.
 *
 * The directory is gitignored, and `readOutbox` backs the development-only
 * page at /dev/outbox so a verification or reset link can be clicked without
 * any email service.
 */

import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { OutgoingEmail } from "./types";

/** The outbox directory, or null when it is unset or explicitly disabled. */
export function outboxDir(env: NodeJS.ProcessEnv = process.env): string | null {
  const dir = env.EMAIL_OUTBOX_DIR?.trim();
  return dir && dir !== "/dev/null" ? dir : null;
}

export type OutboxMessage = OutgoingEmail & { file: string; sentAt: string };

export const outboxProvider = {
  name: "outbox",
  async send(message: OutgoingEmail): Promise<void> {
    const dir = outboxDir();
    if (!dir) {
      // Loud, not silent: without a directory there is nowhere to write, so a
      // deployment that expected delivery must fail instead of dropping mail.
      throw new Error("EMAIL_OUTBOX_DIR is not set; the file outbox cannot write this message");
    }
    await mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const safeTo = message.to.replace(/[^a-zA-Z0-9@._-]/g, "_");
    const file = path.join(dir, `${stamp}-${safeTo}-${message.template}.json`);
    await writeFile(
      file,
      `${JSON.stringify({ ...message, sentAt: new Date().toISOString() }, null, 2)}\n`,
      "utf8",
    );
  },
};

/** Newest first, capped. Used by the development outbox page. */
export async function readOutbox(limit = 50): Promise<OutboxMessage[]> {
  const dir = outboxDir();
  if (!dir) return [];

  let files: string[];
  try {
    files = await readdir(dir);
  } catch {
    return [];
  }

  const messages: OutboxMessage[] = [];
  for (const file of files.filter((name) => name.endsWith(".json")).sort().reverse().slice(0, limit)) {
    try {
      const parsed = JSON.parse(await readFile(path.join(dir, file), "utf8")) as OutgoingEmail & {
        sentAt?: string;
      };
      messages.push({ ...parsed, file, sentAt: parsed.sentAt ?? "" });
    } catch {
      // A half-written or hand-edited file is skipped rather than crashing the page.
    }
  }
  return messages;
}
