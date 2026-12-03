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
    const result = await confirmTotpSetup(db, user.id, stringField(body, "code"), clientIp(request));
    return json({
      ok: true,
      totpEnabled: true,
      secret: result.secret,
      recoveryCodes: result.codes,
      recoveryCodesCount: result.codes.length,
      recoveryNote: "Save these now. Each can be used once to sign in without your authenticator app, and they are never stored in clear text.",
    });
  } catch (error) {
    return errorResponse(error);
  }
}
