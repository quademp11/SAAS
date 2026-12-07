import { readChecklist, readOverview } from "@/server/onboarding";
import { database } from "@/server/database";
import { errorResponse, json, requireBusiness } from "@/server/http";

export async function GET(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "business.read");
    const [checklist, overview] = await Promise.all([readChecklist(db, ctx), readOverview(db, ctx)]);
    return json({ checklist, overview });
  } catch (error) {
    return errorResponse(error);
  }
}
