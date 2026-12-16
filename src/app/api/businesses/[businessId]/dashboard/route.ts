import { database } from "@/server/database";
import { errorResponse, json, requireBusiness } from "@/server/http";
import { dashboardReport } from "@/server/reports/dashboard";

type Params = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    return json({ dashboard: await dashboardReport(db, context) });
  } catch (error) {
    return errorResponse(error);
  }
}
