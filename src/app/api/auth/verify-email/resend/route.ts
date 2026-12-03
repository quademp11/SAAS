import { resendVerification } from "@/server/auth/service";
import { database } from "@/server/database";
import { assertSameOrigin, clientIp, errorResponse, json, readJson, stringField } from "@/server/http";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await readJson(request);
    // Identical answer for a known, unknown or already-verified address.
    await resendVerification(database(), stringField(body, "email"), clientIp(request));
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
