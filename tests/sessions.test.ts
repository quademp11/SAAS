import { describe, expect, test , setDefaultTimeout } from "bun:test";
import {
  listSessions,
  login,
  revokeAllSessions,
  revokeSession,
  sessionFromToken,
  signup,
  verifyEmail,
} from "../src/server/auth/service";
import { freshDatabase } from "./support/db";
import { PASSWORD } from "./support/fixtures";

// Bun applies the default timeout per test file, and a migrated PGlite database
// takes 5–9 seconds on a slow machine (the slowest measured test was 7.5s), past
// Bun’s 5s default. 30s keeps plain `bun test` reliable without hiding a hang.
setDefaultTimeout(30_000);

const EMAIL = "owner@example.test";

async function verifiedUser() {
  const { db } = await freshDatabase();
  const { verificationToken } = await signup(db, { email: EMAIL, password: PASSWORD });
  await verifyEmail(db, verificationToken);
  const first = await login(db, { email: EMAIL, password: PASSWORD });
  const session = await sessionFromToken(db, first.token);
  if (!session) throw new Error("expected a session");
  return { db, userId: session.user.id, sessionId: session.sessionId, token: first.token };
}

describe("session management", () => {
  test("lists both devices and flags the caller's own session", async () => {
    const { db, userId, sessionId } = await verifiedUser();
    const second = await login(db, { email: EMAIL, password: PASSWORD, userAgent: "second-device" });
    expect(second.token).toBeTruthy();

    const sessions = await listSessions(db, userId, sessionId);
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((row) => row.current)).toHaveLength(1);
    expect(sessions.find((row) => row.current)?.id).toBe(sessionId);
  });

  test("revokes one session, then every other session, keeping the caller signed in", async () => {
    const { db, userId, sessionId } = await verifiedUser();
    await login(db, { email: EMAIL, password: PASSWORD });

    const other = (await listSessions(db, userId, sessionId)).find((row) => !row.current);
    expect(other).toBeTruthy();

    expect(await revokeSession(db, userId, other!.id)).toBe(true);
    expect(await listSessions(db, userId, sessionId)).toHaveLength(1);

    await login(db, { email: EMAIL, password: PASSWORD });
    const revoked = await revokeAllSessions(db, userId, sessionId);
    expect(revoked).toBe(1);

    const remaining = await listSessions(db, userId, sessionId);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].id).toBe(sessionId);
  });

  test("one user cannot revoke another user's session", async () => {
    const { db, userId } = await verifiedUser();
    const second = await signup(db, { email: "second@example.test", password: PASSWORD });
    await verifyEmail(db, second.verificationToken);
    const otherLogin = await login(db, { email: "second@example.test", password: PASSWORD });
    const otherSession = await sessionFromToken(db, otherLogin.token);
    expect(otherSession).toBeTruthy();

    // The caller passes their own user id, so the other user's row is invisible.
    expect(await revokeSession(db, userId, otherSession!.sessionId)).toBe(false);
    const stillThere = await listSessions(db, otherSession!.user.id, otherSession!.sessionId);
    expect(stillThere).toHaveLength(1);
  });
});
