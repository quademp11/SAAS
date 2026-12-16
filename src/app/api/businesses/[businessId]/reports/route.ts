import { database } from "@/server/database";
import { errorResponse, json, requireBusiness } from "@/server/http";
import { listAvailableReports } from "@/server/reports/api";

type Params = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    return json({ reports: listAvailableReports(context) });
  } catch (error) {
    return errorResponse(error);
  }
}
