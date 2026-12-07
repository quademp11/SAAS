import { createCatalogItem, isCatalogKind, listCatalog } from "@/server/catalog";
import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, readJson, requireBusiness } from "@/server/http";

export async function GET(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "business.read");
    return json(await listCatalog(db, ctx));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "catalog.write");
    const body = await readJson(request);
    const kind = String(body.kind ?? "");
    if (!isCatalogKind(kind)) return json({ error: "kind must be categories, units or tags" }, 400);
    const item = await createCatalogItem(db, ctx, kind, {
      name: typeof body.name === "string" ? body.name : "",
      symbol: typeof body.symbol === "string" ? body.symbol : undefined,
    });
    return json({ item }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
