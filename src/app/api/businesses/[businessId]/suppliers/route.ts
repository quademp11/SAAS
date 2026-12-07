import { createSupplier, listSuppliers, SUPPLIER_SORTS } from "@/server/suppliers";
import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, readJson, requireBusiness } from "@/server/http";
import { parseListParams } from "@/server/list-query";

export async function GET(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "business.read");
    const params = parseListParams(new URL(request.url), { sorts: SUPPLIER_SORTS, defaultSort: "name" });
    return json(await listSuppliers(db, ctx, params));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "products.write");
    const body = await readJson(request);
    const supplier = await createSupplier(db, ctx, {
      name: typeof body.name === "string" ? body.name : "",
      phone: typeof body.phone === "string" ? body.phone : undefined,
      email: typeof body.email === "string" ? body.email : undefined,
      address: typeof body.address === "string" ? body.address : undefined,
      notes: typeof body.notes === "string" ? body.notes : undefined,
    });
    return json({ supplier }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
