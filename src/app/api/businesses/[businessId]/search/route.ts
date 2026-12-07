import { database } from "@/server/database";
import { errorResponse, json, requireBusiness } from "@/server/http";
import { searchBusiness } from "@/server/search";

export async function GET(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "business.read");
    const query = new URL(request.url).searchParams.get("q") ?? "";
    return json(await searchBusiness(db, ctx, query));
  } catch (error) {
    return errorResponse(error);
  }
}
