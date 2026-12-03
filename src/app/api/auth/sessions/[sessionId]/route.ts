import { revokeSession, sessionFromToken } from "@/server/auth/service";
import { database } from "@/server/database";
import { NotFoundError, UnauthenticatedError } from "@/server/errors";
import { assertSameOrigin, errorResponse, json, sessionToken } from "@/server/http";

export async function DELETE(request: Request, context: { params: Promise<{ sessionId: string }> }) {
  try {
    assertSameOrigin(request);
    const db = database();
    const token = sessionToken(request);
    if (!token) throw new UnauthenticatedError();
    const session = await sessionFromToken(db, token);
    if (!session) throw new UnauthenticatedError("Your session has expired; sign in again");

    const { sessionId } = await context.params;
    // The user id comes from the verified session, never from the request.
    const revoked = await revokeSession(db, session.user.id, sessionId);
    if (!revoked) throw new NotFoundError("That session is not available");
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
