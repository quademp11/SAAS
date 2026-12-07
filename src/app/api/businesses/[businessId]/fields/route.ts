import { createField, listFields } from "@/server/fields";
import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, readJson, requireBusiness } from "@/server/http";

export async function GET(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "business.read");
    return json({ fields: await listFields(db, ctx) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "settings.update");
    const body = await readJson(request);
    const field = await createField(db, ctx, {
      entity: String(body.entity ?? ""),
      label: String(body.label ?? ""),
      kind: String(body.kind ?? ""),
      options: body.options,
    });
    return json({ field }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
