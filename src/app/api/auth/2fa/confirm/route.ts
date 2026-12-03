import { confirmTotpSetup } from "@/server/auth/service";
import { database } from "@/server/database";
import {
  assertSameOrigin,
  clientIp,
  errorResponse,
  json,
  readJson,
  requireSession,
  stringField,
} from "@/server/http";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const db = database();
    const user = await requireSession(db, request);
    const body = await readJson(request);
    await confirmTotpSetup(db, user.id, stringField(body, "code"), clientIp(request));
    return json({ ok: true, totpEnabled: true });
  } catch (error) {
    return errorResponse(error);
  }
}
