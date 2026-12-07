import { setSampleData } from "@/server/onboarding";
import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, readJson, requireBusiness } from "@/server/http";

export async function POST(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "settings.update");
    const body = await readJson(request);
    if (typeof body.enabled !== "boolean") {
      return json({ error: { code: "validation_error", message: "enabled must be true or false" } }, 400);
    }
    const counts = await setSampleData(db, ctx, body.enabled);
    return json({ sample: counts });
  } catch (error) {
    return errorResponse(error);
  }
}
