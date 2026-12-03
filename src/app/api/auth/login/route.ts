import { login } from "@/server/auth/service";
import { database } from "@/server/database";
import {
  assertSameOrigin,
  clientIp,
  errorResponse,
  json,
  readJson,
  setSessionCookie,
  stringField,
} from "@/server/http";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await readJson(request);
    const result = await login(database(), {
      email: stringField(body, "email"),
      password: stringField(body, "password"),
      totp: typeof body.totp === "string" ? body.totp : undefined,
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
    });

    return setSessionCookie(json({ user: result.user }), result.token, result.expiresAt);
  } catch (error) {
    return errorResponse(error);
  }
}
