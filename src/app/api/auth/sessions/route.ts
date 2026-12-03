import { listSessions, revokeAllSessions, sessionFromToken } from "@/server/auth/service";
import { database } from "@/server/database";
import { UnauthenticatedError } from "@/server/errors";
import { assertSameOrigin, errorResponse, json, sessionToken } from "@/server/http";

/** Resolve the caller and their own session id from the cookie. */
async function current(request: Request, db: ReturnType<typeof database>) {
  const token = sessionToken(request);
  if (!token) throw new UnauthenticatedError();
  const session = await sessionFromToken(db, token);
  if (!session) throw new UnauthenticatedError("Your session has expired; sign in again");
  return session;
}

export async function GET(request: Request) {
  try {
    const db = database();
    const session = await current(request, db);
    return json({ sessions: await listSessions(db, session.user.id, session.sessionId) });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Sign out every other device, keeping the caller signed in. */
export async function DELETE(request: Request) {
  try {
    assertSameOrigin(request);
    const db = database();
    const session = await current(request, db);
    const revoked = await revokeAllSessions(db, session.user.id, session.sessionId);
    return json({ revoked });
  } catch (error) {
    return errorResponse(error);
  }
}
