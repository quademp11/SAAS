import { logout } from "@/server/auth/service";
import { database } from "@/server/database";
import { assertSameOrigin, clearSessionCookie, errorResponse, json, sessionToken } from "@/server/http";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const token = sessionToken(request);
    if (token) await logout(database(), token);
    return clearSessionCookie(json({ ok: true }));
  } catch (error) {
    return errorResponse(error);
  }
}
