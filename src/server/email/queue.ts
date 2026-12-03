/**
 * The email queue, working on a `Tx` so an envelope is inserted in the same
 * transaction as the action that caused it: a rolled-back signup, reset or
 * resend leaves no email behind. There is no module-level database cache and
 * every query is awaited.
 *
 * `email_queue` is the one table outside RLS (it holds recipient addresses and
 * the rendered body until delivery). The cron worker is the only reader of the
 * body, and a sent row has its body cleared.
 */

import { randomUUID } from "node:crypto";
import type { Tx } from "../db";
import type { OutgoingEmail, QueuedEmail } from "./types";

/** Attempts before an envelope is marked failed instead of retried. */
export const MAX_ATTEMPTS = 5;

/** A "sending" row older than this is assumed to belong to a dead worker. */
export const STUCK_AFTER_MINUTES = 5;

const COLUMNS = `id, to_address, subject, text_body, html_body, template, status, attempts,
                 next_attempt_at, last_error, created_at, sent_at`;

type Row = {
  id: string;
  to_address: string;
  subject: string;
  text_body: string;
  html_body: string | null;
  template: string;
  status: QueuedEmail["status"];
  attempts: number;
  next_attempt_at: Date | string;
  last_error: string | null;
  created_at: Date | string;
  sent_at: Date | string | null;
};

function toEmail(row: Row): QueuedEmail {
  return {
    id: row.id,
    to: row.to_address,
    subject: row.subject,
    text: row.text_body,
    html: row.html_body,
    template: row.template,
    status: row.status,
    attempts: Number(row.attempts),
    nextAttemptAt: row.next_attempt_at,
    lastError: row.last_error,
    createdAt: row.created_at,
    sentAt: row.sent_at,
  };
}

/** Insert one envelope. Call this inside the auth transaction. */
export async function enqueue(tx: Tx, message: OutgoingEmail): Promise<string> {
  const id = randomUUID();
  await tx.query(
    `insert into email_queue (id, to_address, subject, text_body, html_body, template, status, attempts, next_attempt_at)
     values ($1, $2, $3, $4, $5, $6, 'pending', 0, now())`,
    [id, message.to, message.subject, message.text, message.html, message.template],
  );
  return id;
}

/**
 * Claim up to `limit` due envelopes, marking them "sending" in the same
 * statement so two workers cannot pick the same row.
 */
export async function claimDue(tx: Tx, limit = 20): Promise<QueuedEmail[]> {
  const rows = await tx.query<Row>(
    `update email_queue
        set status = 'sending', next_attempt_at = now()
      where id in (
        select id from email_queue
         where status = 'pending' and next_attempt_at <= now()
         order by created_at
         limit $1
         for update
      )
      returning ${COLUMNS}`,
    [limit],
  );
  return rows.map(toEmail);
}

/** Mark delivered and clear the body so no token stays in the database. */
export async function markSent(tx: Tx, id: string): Promise<void> {
  await tx.query(
    `update email_queue
        set status = 'sent', sent_at = now(), text_body = '', html_body = null, last_error = null
      where id = $1`,
    [id],
  );
}

export type FailureOutcome = { status: "pending" | "failed"; attempts: number; retryInSeconds: number };

/**
 * Count a failed attempt and schedule the retry with exponential backoff
 * (30s, 60s, 120s, 240s), or mark it failed after MAX_ATTEMPTS.
 */
export async function markFailed(tx: Tx, id: string, error: string): Promise<FailureOutcome> {
  const rows = await tx.query<{ attempts: number }>(
    `update email_queue
        set attempts = attempts + 1, last_error = $2
      where id = $1
      returning attempts`,
    [id, error.slice(0, 500)],
  );
  const attempts = Number(rows[0]?.attempts ?? 0);

  if (attempts >= MAX_ATTEMPTS) {
    await tx.query(`update email_queue set status = 'failed', next_attempt_at = now() where id = $1`, [id]);
    return { status: "failed", attempts, retryInSeconds: 0 };
  }

  const retryInSeconds = Math.min(60 * 60, 30 * 2 ** Math.max(0, attempts - 1));
  await tx.query(
    `update email_queue
        set status = 'pending', next_attempt_at = now() + ($2::int * interval '1 second')
      where id = $1`,
    [id, retryInSeconds],
  );
  return { status: "pending", attempts, retryInSeconds };
}

/**
 * Return rows abandoned mid-send by a crashed worker to the queue. A worker
 * sets "sending" while it holds the row; if the process dies the row would
 * otherwise never be retried.
 */
export async function recoverStuck(tx: Tx, olderThanMinutes = STUCK_AFTER_MINUTES): Promise<number> {
  const rows = await tx.query<{ id: string }>(
    `update email_queue
        set status = 'pending', next_attempt_at = now()
      where status = 'sending'
        and next_attempt_at <= now() - ($1::int * interval '1 minute')
      returning id`,
    [olderThanMinutes],
  );
  return rows.length;
}

/** Test and diagnostics helper: the current state of one envelope. */
export async function queuedById(tx: Tx, id: string): Promise<QueuedEmail | null> {
  const rows = await tx.query<Row>(`select ${COLUMNS} from email_queue where id = $1`, [id]);
  return rows[0] ? toEmail(rows[0]) : null;
}
