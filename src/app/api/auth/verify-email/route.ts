import { verifyEmail } from "@/server/auth/service";
import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, readJson, stringField } from "@/server/http";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await readJson(request);
    await verifyEmail(database(), stringField(body, "token"));
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
