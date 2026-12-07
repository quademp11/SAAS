import { createProduct, listProducts, PRODUCT_SORTS } from "@/server/products";
import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, readJson, requireBusiness } from "@/server/http";
import { parseListParams } from "@/server/list-query";

export async function GET(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "business.read");
    const params = parseListParams(new URL(request.url), { sorts: PRODUCT_SORTS, defaultSort: "name" });
    return json(await listProducts(db, ctx, params));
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
    const product = await createProduct(db, ctx, {
      name: typeof body.name === "string" ? body.name : "",
      sku: typeof body.sku === "string" ? body.sku : undefined,
      barcode: typeof body.barcode === "string" ? body.barcode : undefined,
      categoryId: typeof body.categoryId === "string" ? body.categoryId : null,
      unit: typeof body.unit === "string" ? body.unit : undefined,
      priceMinor: body.priceMinor as number | undefined,
      costMinor: body.costMinor as number | undefined,
      taxRateId: typeof body.taxRateId === "string" ? body.taxRateId : null,
      trackStock: body.trackStock === true,
      variants: Array.isArray(body.variants) ? (body.variants as never) : undefined,
      tags: Array.isArray(body.tags) ? (body.tags as string[]) : undefined,
      customFields:
        typeof body.customFields === "object" && body.customFields !== null
          ? (body.customFields as Record<string, unknown>)
          : undefined,
    });
    return json({ product }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
