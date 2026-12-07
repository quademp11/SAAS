import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, requireBusiness } from "@/server/http";
import { deleteView } from "@/server/views";

export async function DELETE(request: Request, context: { params: Promise<{ businessId: string; viewId: string }> }) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, viewId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "business.read");
    await deleteView(db, ctx, viewId);
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
