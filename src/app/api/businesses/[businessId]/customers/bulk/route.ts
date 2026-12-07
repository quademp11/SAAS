import { bulkCustomers } from "@/server/customers";
import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, readJson, requireBusiness } from "@/server/http";

export async function PATCH(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "customers.write");
    const body = await readJson(request);
    const result = await bulkCustomers(db, ctx, { ids: body.ids, action: String(body.action ?? "") });
    return json(result);
  } catch (error) {
    return errorResponse(error);
  }
}
