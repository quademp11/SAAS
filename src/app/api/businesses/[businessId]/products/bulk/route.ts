import { bulkProducts } from "@/server/products";
import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, readJson, requireBusiness } from "@/server/http";

export async function PATCH(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "products.write");
    const body = await readJson(request);
    return json(await bulkProducts(db, ctx, { ids: body.ids, action: String(body.action ?? "") }));
  } catch (error) {
    return errorResponse(error);
  }
}
