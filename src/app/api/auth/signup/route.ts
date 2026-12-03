import { database } from "@/server/database";
import { assertSameOrigin, clientIp, errorResponse, json, readJson, stringField } from "@/server/http";
import { signup } from "@/server/auth/service";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await readJson(request);
    const result = await signup(database(), {
      email: stringField(body, "email"),
      password: stringField(body, "password"),
      ip: clientIp(request),
    });

    // The verification email is queued inside the signup transaction. The token
    // is never returned to the browser: in development it is readable at
    // /dev/outbox, and in production real delivery is still outstanding.
    return json({ userId: result.userId }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
