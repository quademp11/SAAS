import { createBusiness, listBusinesses } from "@/server/businesses";
import { database } from "@/server/database";
import { ForbiddenError } from "@/server/errors";
import {
  assertSameOrigin,
  errorResponse,
  json,
  readJson,
  requireSession,
  stringField,
} from "@/server/http";

export async function GET(request: Request) {
  try {
    const db = database();
    const user = await requireSession(db, request);
    return json({ businesses: await listBusinesses(db, user.id) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const db = database();
    const user = await requireSession(db, request);
    if (!user.emailVerified) throw new ForbiddenError("Verify your email before creating a business");

    const body = await readJson(request);
    const business = await createBusiness(db, user.id, {
      name: stringField(body, "name"),
      currency: stringField(body, "currency"),
      country: typeof body.country === "string" ? body.country : "AE",
    });
    return json({ business }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
