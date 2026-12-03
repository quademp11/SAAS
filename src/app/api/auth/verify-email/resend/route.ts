import { resendVerification } from "@/server/auth/service";
import { database } from "@/server/database";
import { assertSameOrigin, clientIp, errorResponse, json, readJson, stringField } from "@/server/http";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await readJson(request);
    const result = await resendVerification(database(), stringField(body, "email"), clientIp(request));

    // Always the same answer, whether or not the address exists.
    return json({
      ok: true,
      ...(process.env.NODE_ENV === "production" || !result.token ? {} : { verificationToken: result.token }),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
