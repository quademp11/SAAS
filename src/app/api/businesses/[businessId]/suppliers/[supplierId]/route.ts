import { setSupplierArchived, updateSupplier, type SupplierInput } from "@/server/suppliers";
import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, readJson, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string; supplierId: string }> };

export async function PATCH(request: Request, context: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, supplierId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "products.write");
    const body = await readJson(request);
    const patch: Partial<SupplierInput> = {};
    for (const key of ["name", "phone", "email", "address", "notes"] as const) {
      if (body[key] !== undefined) patch[key] = body[key] as string;
    }
    return json({ supplier: await updateSupplier(db, ctx, supplierId, patch) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, context: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, supplierId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "products.write");
    return json({ supplier: await setSupplierArchived(db, ctx, supplierId, true) });
  } catch (error) {
    return errorResponse(error);
  }
}
