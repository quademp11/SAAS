import { getProduct, setProductArchived, updateProduct, type ProductInput } from "@/server/products";
import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, readJson, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string; productId: string }> };

export async function GET(request: Request, context: Params) {
  try {
    const db = database();
    const { businessId, productId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "business.read");
    return json({ product: await getProduct(db, ctx, productId) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, context: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, productId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "products.write");
    const body = await readJson(request);
    const patch: Partial<ProductInput> = {};
    for (const key of ["name", "sku", "barcode", "unit"] as const) {
      if (body[key] !== undefined) patch[key] = body[key] as string;
    }
    for (const key of ["priceMinor", "costMinor"] as const) {
      if (body[key] !== undefined) patch[key] = body[key] as number;
    }
    if (body.categoryId !== undefined) patch.categoryId = typeof body.categoryId === "string" ? body.categoryId : null;
    if (body.taxRateId !== undefined) patch.taxRateId = typeof body.taxRateId === "string" ? body.taxRateId : null;
    if (body.trackStock !== undefined) patch.trackStock = body.trackStock === true;
    if (body.variants !== undefined) patch.variants = body.variants as ProductInput["variants"];
    if (body.tags !== undefined) patch.tags = body.tags as string[];
    if (body.customFields !== undefined) patch.customFields = body.customFields as Record<string, unknown>;
    return json({ product: await updateProduct(db, ctx, productId, patch) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, context: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, productId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "products.write");
    return json({ product: await setProductArchived(db, ctx, productId, true) });
  } catch (error) {
    return errorResponse(error);
  }
}
