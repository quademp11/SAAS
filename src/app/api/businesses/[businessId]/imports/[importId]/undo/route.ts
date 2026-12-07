import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, requireBusiness } from "@/server/http";
import { undoImport } from "@/server/imports";

export async function POST(
  request: Request,
  context: { params: Promise<{ businessId: string; importId: string }> },
) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, importId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "import.run");
    return json(await undoImport(db, ctx, importId));
  } catch (error) {
    return errorResponse(error);
  }
}
