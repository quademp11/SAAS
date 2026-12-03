import { requestPasswordReset } from "@/server/auth/service";
import { database } from "@/server/database";
import { assertSameOrigin, clientIp, errorResponse, json, readJson, stringField } from "@/server/http";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await readJson(request);
    // The service answers the same way whether or not the address exists, and
    // only queues an email when it does; the response must not reveal which.
    await requestPasswordReset(database(), stringField(body, "email"), clientIp(request));
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
