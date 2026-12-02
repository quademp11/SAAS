import { startTotpSetup } from "@/server/auth/service";
import { otpauthUrl } from "@/server/auth/totp";
import { brand } from "@/lib/brand";
import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, requireSession } from "@/server/http";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const db = database();
    const user = await requireSession(db, request);
    const { secret } = await startTotpSetup(db, user.id);

    return json({
      secret,
      otpauthUrl: otpauthUrl(brand.name, user.email, secret),
      confirmWith: "POST /api/auth/2fa/confirm with { code }",
    });
  } catch (error) {
    return errorResponse(error);
  }
}
