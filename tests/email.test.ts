import { describe, expect, test , setDefaultTimeout } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { requestPasswordReset, resendVerification, signup } from "../src/server/auth/service";
import { assertCronSecret, processEmailQueue } from "../src/server/email/cron";
import { MAX_ATTEMPTS, claimDue, enqueue, markFailed, recoverStuck } from "../src/server/email/queue";
import { verificationEmail } from "../src/server/email/templates";
import { ConflictError, ForbiddenError } from "../src/server/errors";
import type { Db } from "../src/server/db";
import { freshDatabase } from "./support/db";
import { PASSWORD } from "./support/fixtures";

// Bun applies the default timeout per test file, and a migrated PGlite database
// takes 5–9 seconds on a slow machine (the slowest measured test was 7.5s), past
// Bun’s 5s default. 30s keeps plain `bun test` reliable without hiding a hang.
setDefaultTimeout(30_000);

const EMAIL = "owner@example.test";

async function emailCount(db: Db): Promise<number> {
  const rows = await db.query<{ n: number }>("select count(*)::int as n from email_queue");
  return Number(rows[0]?.n ?? 0);
}

describe("queuing happens in the same transaction as the auth action", () => {
  test("signup, resend and reset each queue one message with a working link", async () => {
    const { db } = await freshDatabase();

    await signup(db, { email: EMAIL.toUpperCase(), password: PASSWORD });
    await resendVerification(db, EMAIL);
    await requestPasswordReset(db, EMAIL);

    expect(await emailCount(db)).toBe(3);

    const rows = await db.query<{ template: string; to_address: string; status: string; text_body: string }>(
      `select template, to_address, status, text_body from email_queue`,
    );
    const templates = rows.map((row) => row.template).sort();
    expect(templates).toEqual(["reset", "verification", "verification"]);
    expect(rows.every((row) => row.to_address === EMAIL)).toBe(true);
    expect(rows.every((row) => row.status === "pending")).toBe(true);

    const verification = rows.find((row) => row.template === "verification");
    const reset = rows.find((row) => row.template === "reset");
    expect(verification?.text_body).toContain("/verify-email?token=");
    expect(reset?.text_body).toContain("/reset-password?token=");
  });

  test("a duplicate signup rolls back and queues nothing", async () => {
    const { db } = await freshDatabase();
    await signup(db, { email: EMAIL, password: PASSWORD });
    expect(await emailCount(db)).toBe(1);

    await expect(signup(db, { email: EMAIL.toUpperCase(), password: PASSWORD })).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(await emailCount(db)).toBe(1);
  });

  test("a signup rejected before its transaction queues nothing", async () => {
    const { db } = await freshDatabase();
    await expect(signup(db, { email: "owner@example.test", password: "short" })).rejects.toBeTruthy();
    expect(await emailCount(db)).toBe(0);
  });

  test("an unknown address queues nothing and is answered the same way", async () => {
    const { db } = await freshDatabase();

    const unknownReset = await requestPasswordReset(db, "nobody@example.test");
    const unknownResend = await resendVerification(db, "nobody@example.test");

    expect(unknownReset).toEqual({ token: null });
    expect(unknownResend).toEqual({ token: null });
    expect(await emailCount(db)).toBe(0);
  });
});

describe("queue retries", () => {
  test("a failure backs off, then fails after the maximum attempts", async () => {
    const { db } = await freshDatabase();
    const id = await db.transaction((tx) =>
      enqueue(tx, { to: EMAIL, ...verificationEmail("token-for-retry", "Owner") }),
    );

    const claimed = await db.transaction((tx) => claimDue(tx, 10));
    expect(claimed.map((email) => email.id)).toEqual([id]);

    const first = await db.transaction((tx) => markFailed(tx, id, "provider unavailable"));
    expect(first).toEqual({ status: "pending", attempts: 1, retryInSeconds: 30 });

    // The backoff window holds the row back from the next claim.
    expect(await db.transaction((tx) => claimDue(tx, 10))).toHaveLength(0);
    const scheduled = await db.query<{ next_attempt_at: Date | string }>(
      `select next_attempt_at from email_queue where id = $1`,
      [id],
    );
    expect(new Date(scheduled[0].next_attempt_at).getTime()).toBeGreaterThan(Date.now() + 20_000);

    for (let attempt = 2; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const outcome = await db.transaction((tx) => markFailed(tx, id, "provider unavailable"));
      expect(outcome.attempts).toBe(attempt);
      expect(outcome.status).toBe(attempt === MAX_ATTEMPTS ? "failed" : "pending");
    }

    const row = await db.query<{ status: string; attempts: number }>(
      `select status, attempts from email_queue where id = $1`,
      [id],
    );
    expect(row[0].status).toBe("failed");
    expect(Number(row[0].attempts)).toBe(MAX_ATTEMPTS);
  });

  test("a row abandoned mid-send by a dead worker goes back to pending", async () => {
    const { db, exec } = await freshDatabase();
    const id = await db.transaction((tx) => enqueue(tx, { to: EMAIL, ...verificationEmail("token-stuck", "Owner") }));

    await db.transaction((tx) => claimDue(tx, 5));
    const claimed = await db.query<{ status: string }>(`select status from email_queue where id = $1`, [id]);
    expect(claimed[0].status).toBe("sending");

    // Pretend the worker claimed it ten minutes ago and then died.
    await exec(`update email_queue set next_attempt_at = now() - interval '10 minutes' where id = '${id}'`);
    const recovered = await db.transaction((tx) => recoverStuck(tx));
    expect(recovered).toBe(1);

    const row = await db.query<{ status: string }>(`select status from email_queue where id = $1`, [id]);
    expect(row[0].status).toBe("pending");
  });
});

describe("the cron worker", () => {
  test("refuses a missing, wrong or unconfigured secret", async () => {
    const { db } = await freshDatabase();

    expect(() => assertCronSecret(null, "s3cret")).toThrow(ForbiddenError);
    expect(() => assertCronSecret("wrong", "s3cret")).toThrow(ForbiddenError);
    expect(() => assertCronSecret("s3cret", undefined)).toThrow(ForbiddenError);
    await expect(processEmailQueue(db, null, "s3cret")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(processEmailQueue(db, "wrong", "s3cret")).rejects.toBeInstanceOf(ForbiddenError);
  });

  test("delivers once, clears the body and never logs the token", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "outbox-"));
    const previous = {
      provider: process.env.EMAIL_PROVIDER,
      outbox: process.env.EMAIL_OUTBOX_DIR,
    };
    process.env.EMAIL_PROVIDER = "outbox";
    process.env.EMAIL_OUTBOX_DIR = dir;

    try {
      const { db } = await freshDatabase();
      await signup(db, { email: EMAIL, password: PASSWORD });

      const queued = await db.query<{ text_body: string }>(`select text_body from email_queue`);
      const token = /token=([A-Za-z0-9_-]+)/.exec(queued[0].text_body)?.[1];
      expect(token).toBeTruthy();

      const logged: string[] = [];
      const original = { log: console.log, info: console.info, warn: console.warn, error: console.error };
      const capture = (...args: unknown[]) => {
        logged.push(args.map((value) => String(value)).join(" "));
      };
      console.log = capture;
      console.info = capture;
      console.warn = capture;
      console.error = capture;

      let result;
      try {
        result = await processEmailQueue(db, "cron-secret", "cron-secret");
      } finally {
        console.log = original.log;
        console.info = original.info;
        console.warn = original.warn;
        console.error = original.error;
      }

      expect(result).toMatchObject({ claimed: 1, sent: 1, retried: 0, failed: 0 });

      const written = (await readdir(dir)).filter((file) => file.endsWith(".json"));
      expect(written).toHaveLength(1);
      expect(await readFile(path.join(dir, written[0]), "utf8")).toContain(`token=${token!}`);

      // The token reached the outbox file and nothing else.
      expect(logged.join("\n")).not.toContain(token!);

      const after = await db.query<{ status: string; text_body: string; sent_at: Date | string | null }>(
        `select status, text_body, sent_at from email_queue`,
      );
      expect(after[0].status).toBe("sent");
      expect(after[0].text_body).toBe("");
      expect(after[0].sent_at).toBeTruthy();
    } finally {
      await rm(dir, { recursive: true, force: true });
      if (previous.provider === undefined) delete process.env.EMAIL_PROVIDER;
      else process.env.EMAIL_PROVIDER = previous.provider;
      if (previous.outbox === undefined) delete process.env.EMAIL_OUTBOX_DIR;
      else process.env.EMAIL_OUTBOX_DIR = previous.outbox;
    }
  });
});
