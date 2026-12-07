import { describe, expect, test , setDefaultTimeout } from "bun:test";
import {
  confirmTotpSetup,
  login,
  requestPasswordReset,
  resendVerification,
  signup,
  startTotpSetup,
  verifyEmail,
} from "../src/server/auth/service";
import { totpCode, totpCounter } from "../src/server/auth/totp";
import { TooManyRequestsError, UnauthenticatedError, ValidationError } from "../src/server/errors";
import { freshDatabase, type TestDatabase } from "./support/db";
import { PASSWORD } from "./support/fixtures";

// Bun applies the default timeout per test file, and a migrated PGlite database
// takes 5–9 seconds on a slow machine (the slowest measured test was 7.5s), past
// Bun’s 5s default. 30s keeps plain `bun test` reliable without hiding a hang.
setDefaultTimeout(30_000);

const EMAIL = "throttle@example.test";
const IP = "203.0.113.7";

async function verifiedUser(db: TestDatabase["db"], email = EMAIL): Promise<string> {
  const { userId, verificationToken } = await signup(db, { email, password: PASSWORD });
  await verifyEmail(db, verificationToken);
  return userId;
}

async function wrongPasswords(
  db: TestDatabase["db"],
  times: number,
  email = EMAIL,
  ip = IP,
): Promise<void> {
  for (let attempt = 0; attempt < times; attempt += 1) {
    await expect(login(db, { email, password: "definitely-wrong", ip })).rejects.toBeInstanceOf(
      UnauthenticatedError,
    );
  }
}

describe("login throttling and lockout", () => {
  test("five wrong passwords lock the account, and a correct password is refused too", async () => {
    const { db } = await freshDatabase();
    await verifiedUser(db);

    await wrongPasswords(db, 5);

    const error: unknown = await login(db, { email: EMAIL, password: PASSWORD, ip: IP }).catch((thrown) => thrown);
    expect(error).toBeInstanceOf(TooManyRequestsError);
    expect((error as TooManyRequestsError).retryAfterSeconds).toBeGreaterThan(0);
    expect((error as TooManyRequestsError).status).toBe(429);
  });

  test("an unknown address is throttled identically, with the same message", async () => {
    const { db } = await freshDatabase();
    await verifiedUser(db);

    const ipEmail = "203.0.113.7";
    const ipNobody = "198.51.100.9";

    const known = await login(db, { email: EMAIL, password: "definitely-wrong", ip: ipEmail }).catch((thrown) => thrown);
    const unknown = await login(db, { email: "nobody@example.test", password: "definitely-wrong", ip: ipNobody }).catch(
      (thrown) => thrown,
    );

    expect(known).toBeInstanceOf(UnauthenticatedError);
    expect(unknown).toBeInstanceOf(UnauthenticatedError);
    expect((known as Error).message).toBe((unknown as Error).message);
    expect((known as Error).message).not.toMatch(/exist|found|unknown/i);

    // Build each account to the lock limit with its own IP so the IP counters do
    // not interfere with one another.
    await wrongPasswords(db, 4, EMAIL, ipEmail);
    await wrongPasswords(db, 4, "nobody@example.test", ipNobody);

    for (const [email, ip] of [
      [EMAIL, ipEmail],
      ["nobody@example.test", ipNobody],
    ]) {
      const error: unknown = await login(db, { email, password: "definitely-wrong", ip }).catch((thrown) => thrown);
      expect(error).toBeInstanceOf(TooManyRequestsError);
    }
  });

  test("a successful sign-in clears the counter", async () => {
    const { db } = await freshDatabase();
    await verifiedUser(db);

    await wrongPasswords(db, 4);
    const ok = await login(db, { email: EMAIL, password: PASSWORD, ip: IP });
    expect(ok.user.email).toBe(EMAIL);

    const rows = await db.query<{ failures: number }>(`select failures from auth_throttle`);
    expect(rows).toHaveLength(0);
  });

  test("the lock expires and the next failure doubles it", async () => {
    const { db } = await freshDatabase();
    await verifiedUser(db);

    await wrongPasswords(db, 5);
    const first = await db.query<{ seconds: number }>(
      `select extract(epoch from (locked_until - now()))::int as seconds from auth_throttle where locked_until is not null`,
    );
    expect(first[0]!.seconds).toBeGreaterThan(20);

    // Pretend the first lock has run out, then fail once more.
    await db.query(`update auth_throttle set locked_until = now() - interval '1 second'`);
    await wrongPasswords(db, 1);

    const second = await db.query<{ seconds: number }>(
      `select max(extract(epoch from (locked_until - now()))::int) as seconds from auth_throttle where locked_until is not null`,
    );
    expect(second[0]!.seconds).toBeGreaterThan(first[0]!.seconds);
  });

  test("a lock on one address does not lock another", async () => {
    const { db } = await freshDatabase();
    await verifiedUser(db, "first@example.test");
    await verifiedUser(db, "second@example.test");

    await wrongPasswords(db, 5, "first@example.test", IP);
    const other = await login(db, { email: "second@example.test", password: PASSWORD, ip: "198.51.100.9" });
    expect(other.user.email).toBe("second@example.test");
  });
});

describe("TOTP throttling", () => {
  test("five wrong codes lock sign-in even with the right password", async () => {
    const { db } = await freshDatabase();
    const userId = await verifiedUser(db);
    const { secret } = await startTotpSetup(db, userId);
    await confirmTotpSetup(db, userId, totpCode(secret, totpCounter()));

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(login(db, { email: EMAIL, password: PASSWORD, totp: "000000", ip: IP })).rejects.toBeInstanceOf(
        UnauthenticatedError,
      );
    }

    const error: unknown = await login(db, {
      email: EMAIL,
      password: PASSWORD,
      totp: totpCode(secret, totpCounter()),
      ip: IP,
    }).catch((thrown) => thrown);
    expect(error).toBeInstanceOf(TooManyRequestsError);
  });

  test("confirming a setup code is throttled too", async () => {
    const { db } = await freshDatabase();
    const userId = await verifiedUser(db);
    await startTotpSetup(db, userId);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(confirmTotpSetup(db, userId, "000000", IP)).rejects.toBeInstanceOf(ValidationError);
    }
    await expect(confirmTotpSetup(db, userId, "000000", IP)).rejects.toBeInstanceOf(TooManyRequestsError);
  });
});

describe("signup and email token throttling", () => {
  test("signup attempts from one address are capped", async () => {
    const { db } = await freshDatabase();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await signup(db, { email: `signup-${attempt}@example.test`, password: PASSWORD, ip: IP });
    }
    await expect(
      signup(db, { email: "signup-final@example.test", password: PASSWORD, ip: IP }),
    ).rejects.toBeInstanceOf(TooManyRequestsError);
  });

  test("password reset requests are capped for known and unknown addresses alike", async () => {
    const { db } = await freshDatabase();
    await verifiedUser(db);

    const ipEmail = "203.0.113.7";
    const ipNobody = "198.51.100.9";

    for (let attempt = 0; attempt < 3; attempt += 1) {
      await requestPasswordReset(db, EMAIL, ipEmail);
      await requestPasswordReset(db, "nobody@example.test", ipNobody);
    }

    await expect(requestPasswordReset(db, EMAIL, ipEmail)).rejects.toBeInstanceOf(TooManyRequestsError);
    await expect(requestPasswordReset(db, "nobody@example.test", ipNobody)).rejects.toBeInstanceOf(
      TooManyRequestsError,
    );
  });

  test("verification resends are capped and always answer the same way", async () => {
    const { db } = await freshDatabase();
    await verifiedUser(db);

    const ipEmail = "203.0.113.7";
    const ipUnknown = "198.51.100.9";

    // A verified address always gets { token: null }.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const known = await resendVerification(db, EMAIL, ipEmail);
      expect(known.token).toBeNull();
    }

    // Three different unknown addresses share one IP, so the IP counter is the
    // one that gets exhausted.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const unknown = await resendVerification(db, `unknown-${attempt}@example.test`, ipUnknown);
      expect(unknown.token).toBeNull();
    }

    // The shared IP is now locked; a 4th unknown address is refused even though
    // its account has no failures of its own.
    await expect(
      resendVerification(db, "unknown-4@example.test", ipUnknown),
    ).rejects.toBeInstanceOf(TooManyRequestsError);
  });
});

describe("the security event trail", () => {
  test("failures and lockouts are recorded without the address in clear", async () => {
    const { db } = await freshDatabase();
    const userId = await verifiedUser(db);
    await wrongPasswords(db, 5);

    const events = await db.transaction(async (tx) => {
      await tx.query("select set_config('app.user_id', $1, true)", [userId]);
      return tx.query<{ action: string; email_hash: string | null; detail: Record<string, unknown> | null }>(
        `select action, email_hash, detail from security_events order by created_at`,
      );
    });

    expect(events.length >= 1).toBe(true);
    const actions = events.map((event) => event.action);
    expect(actions).toContain("auth.login_failed");
    expect(events.every((event) => event.email_hash && event.email_hash.length === 64)).toBe(true);
    expect(JSON.stringify(events)).not.toContain(EMAIL);

    const last = events[events.length - 1];
    expect(last?.detail?.lockedUntil).toBeString();
  });

  test("a successful sign-in is recorded", async () => {
    const { db } = await freshDatabase();
    const userId = await verifiedUser(db);
    await wrongPasswords(db, 1);
    await login(db, { email: EMAIL, password: PASSWORD, ip: IP });

    const rows = await db.transaction(async (tx) => {
      await tx.query("select set_config('app.user_id', $1, true)", [userId]);
      return tx.query<{ action: string }>(
        `select action from security_events where action = 'auth.login'`,
      );
    });
    expect(rows).toHaveLength(1);
  });

  test("security events cannot be edited or deleted", async () => {
    const { db } = await freshDatabase();
    await verifiedUser(db);
    await wrongPasswords(db, 1);

    await expect(db.query(`update security_events set action = 'tampered'`)).rejects.toThrow(
      /append-only|permission denied/i,
    );
    await expect(db.query(`delete from security_events`)).rejects.toThrow(/append-only|permission denied/i);
  });
});
