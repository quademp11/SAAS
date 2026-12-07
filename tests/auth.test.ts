import { describe, expect, test , setDefaultTimeout } from "bun:test";
import {
  confirmTotpSetup,
  login,
  logout,
  requestPasswordReset,
  resetPassword,
  sessionFromToken,
  signup,
  startTotpSetup,
  verifyEmail,
} from "../src/server/auth/service";
import { PASSWORD } from "./support/fixtures";
import { ConflictError, UnauthenticatedError, ValidationError } from "../src/server/errors";
import { totpCode, totpCounter } from "../src/server/auth/totp";
import { freshDatabase } from "./support/db";

// Bun applies the default timeout per test file, and a migrated PGlite database
// takes 5–9 seconds on a slow machine (the slowest measured test was 7.5s), past
// Bun’s 5s default. 30s keeps plain `bun test` reliable without hiding a hang.
setDefaultTimeout(30_000);

const EMAIL = "owner@example.test";

async function signedUp() {
  const { db } = await freshDatabase();
  const { userId, verificationToken } = await signup(db, { email: EMAIL, password: PASSWORD });
  return { db, userId, verificationToken };
}

describe("signup and verification", () => {
  test("rejects a duplicate email and a weak password", async () => {
    const { db } = await signedUp();
    await expect(signup(db, { email: EMAIL, password: PASSWORD })).rejects.toBeInstanceOf(ConflictError);
    await expect(signup(db, { email: "x@example.test", password: "short" })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(signup(db, { email: "not-an-email", password: PASSWORD })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  test("a verification token works once", async () => {
    const { db, verificationToken } = await signedUp();
    await verifyEmail(db, verificationToken);
    await expect(verifyEmail(db, verificationToken)).rejects.toBeInstanceOf(ValidationError);
    await expect(verifyEmail(db, "made-up-token")).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("login and sessions", () => {
  test("rejects a wrong password and issues a session on success", async () => {
    const { db, verificationToken } = await signedUp();
    await verifyEmail(db, verificationToken);

    await expect(login(db, { email: EMAIL, password: "wrong-password" })).rejects.toBeInstanceOf(
      UnauthenticatedError,
    );
    await expect(login(db, { email: "nobody@example.test", password: PASSWORD })).rejects.toBeInstanceOf(
      UnauthenticatedError,
    );

    const result = await login(db, { email: EMAIL, password: PASSWORD });
    expect(result.user.email).toBe(EMAIL);
    expect(result.user.emailVerified).toBe(true);

    const session = await sessionFromToken(db, result.token);
    expect(session?.user.id).toBe(result.user.id);
  });

  test("logout revokes the session", async () => {
    const { db } = await signedUp();
    const result = await login(db, { email: EMAIL, password: PASSWORD });
    await logout(db, result.token);
    expect(await sessionFromToken(db, result.token)).toBeNull();
  });

  test("a bogus token is not a session", async () => {
    const { db } = await signedUp();
    expect(await sessionFromToken(db, "not-a-token")).toBeNull();
  });
});

describe("password reset", () => {
  test("resets the password, revokes sessions and burns the token", async () => {
    const { db } = await signedUp();
    const session = await login(db, { email: EMAIL, password: PASSWORD });

    const reset = await requestPasswordReset(db, EMAIL);
    expect(reset.token).not.toBeNull();

    const newPassword = "a-brand-new-passphrase";
    await resetPassword(db, reset.token!, newPassword);

    await expect(login(db, { email: EMAIL, password: PASSWORD })).rejects.toBeInstanceOf(UnauthenticatedError);
    await expect(login(db, { email: EMAIL, password: newPassword })).resolves.toMatchObject({
      user: { email: EMAIL },
    });

    expect(await sessionFromToken(db, session.token)).toBeNull();
    await expect(resetPassword(db, reset.token!, "another-password-here")).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  test("an unknown address gets no token and no error", async () => {
    const { db } = await freshDatabase();
    const result = await requestPasswordReset(db, "ghost@example.test");
    expect(result.token).toBeNull();
  });
});

describe("two-factor authentication", () => {
  test("a recovery code signs in exactly once", async () => {
    const { db } = await signedUp();
    const session = await login(db, { email: EMAIL, password: PASSWORD });
    const { secret } = await startTotpSetup(db, session.user.id);
    const { codes } = await confirmTotpSetup(db, session.user.id, totpCode(secret, totpCounter()));

    expect(codes).toHaveLength(10);
    const result = await login(db, { email: EMAIL, password: PASSWORD, totp: codes[0] });
    expect(result.user.totpEnabled).toBe(true);

    // The second attempt with the same code is a normal credential failure.
    await expect(login(db, { email: EMAIL, password: PASSWORD, totp: codes[0] })).rejects.toBeInstanceOf(
      UnauthenticatedError,
    );
    // A different unused code still works.
    await expect(login(db, { email: EMAIL, password: PASSWORD, totp: codes[1] })).resolves.toMatchObject({
      user: { email: EMAIL },
    });
  });

  test("login requires a valid TOTP once enabled", async () => {
    const { db } = await signedUp();
    const session = await login(db, { email: EMAIL, password: PASSWORD });

    const { secret } = await startTotpSetup(db, session.user.id);
    await expect(confirmTotpSetup(db, session.user.id, "000000")).rejects.toBeInstanceOf(ValidationError);
    await confirmTotpSetup(db, session.user.id, totpCode(secret, totpCounter()));

    await expect(login(db, { email: EMAIL, password: PASSWORD })).rejects.toBeInstanceOf(UnauthenticatedError);
    await expect(login(db, { email: EMAIL, password: PASSWORD, totp: "123456" })).rejects.toBeInstanceOf(
      UnauthenticatedError,
    );

    const result = await login(db, {
      email: EMAIL,
      password: PASSWORD,
      totp: totpCode(secret, totpCounter()),
    });
    expect(result.user.totpEnabled).toBe(true);
  });
});
