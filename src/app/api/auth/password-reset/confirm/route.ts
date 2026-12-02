import { resetPassword } from "@/server/auth/service";
import { database } from "@/server/database";
import { assertSameOrigin, clearSessionCookie, errorResponse, json, readJson, stringField } from "@/server/http";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await readJson(request);
    await resetPassword(database(), stringField(body, "token"), stringField(body, "password"));
    // A reset revokes every session, including this one.
    return clearSessionCookie(json({ ok: true }));
  } catch (error) {
    return errorResponse(error);
  }
}
