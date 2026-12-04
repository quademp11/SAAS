/**
 * The email cron worker.
 *
 * Delivery is not fire-and-forget after a response: a serverless function can
 * be stopped the moment the response is sent, which would leave the queue
 * untouched. Instead a scheduler calls POST /api/email/cron with the secret
 * header, and this worker recovers abandoned rows, claims due ones, delivers
 * them and records the outcome.
 *
 * Nothing here logs a message body or a token. A provider error is truncated
 * and stored in `last_error`; the reference providers never echo the body.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import type { Db } from "../db";
import { ForbiddenError } from "../errors";
import { emailProvider } from "./provider";
import { resolveEmailConfig } from "../settings/resolve";
import { claimDue, markFailed, markSent, recoverStuck } from "./queue";

export const CRON_SECRET_HEADER = "x-email-cron-secret";

export type CronResult = {
  recovered: number;
  claimed: number;
  sent: number;
  retried: number;
  failed: number;
};

/** Constant-time compare, via fixed-length digests. */
function sameSecret(provided: string, expected: string): boolean {
  const left = createHash("sha256").update(provided).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}

/**
 * Refuse the call unless the header matches the configured secret. A missing
 * server secret refuses everything: an unconfigured deployment must not expose
 * an open worker.
 */
export function assertCronSecret(provided: string | null, expected: string | undefined): void {
  if (!expected?.trim()) throw new ForbiddenError("The email worker is not configured");
  if (!provided || !sameSecret(provided, expected)) throw new ForbiddenError("The email worker refused this request");
}

/**
 * Drain the queue once. The provider call happens inside the transaction that
 * holds the row marked "sending", so a crash leaves it recoverable by
 * `recoverStuck` rather than lost or double-sent.
 */
export async function processEmailQueue(
  db: Db,
  providedSecret: string | null,
  expectedSecret: string | undefined = process.env.EMAIL_CRON_SECRET,
): Promise<CronResult> {
  assertCronSecret(providedSecret, expectedSecret);
  // The provider selection is a platform setting; read it on the caller's db.
  const provider = await emailProvider(await resolveEmailConfig({ db }));

  return db.transaction(async (tx) => {
    const recovered = await recoverStuck(tx);
    const due = await claimDue(tx, 20);

    let sent = 0;
    let retried = 0;
    let failed = 0;

    for (const email of due) {
      try {
        await provider.send({
          to: email.to,
          subject: email.subject,
          template: email.template as "verification" | "reset",
          text: email.text,
          html: email.html ?? "",
        });
        await markSent(tx, email.id);
        sent += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const outcome = await markFailed(tx, email.id, message);
        if (outcome.status === "failed") failed += 1;
        else retried += 1;
      }
    }

    return { recovered, claimed: due.length, sent, retried, failed };
  });
}
