import { database } from "@/server/database";
import { errorResponse, json, requireBusiness } from "@/server/http";
import { reportDefinitionFrom, reportOptionsFromQuery, reportScreen } from "@/server/reports/api";

type Params = { params: Promise<{ businessId: string; reportId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId, reportId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    const definition = reportDefinitionFrom(reportId);
    const options = reportOptionsFromQuery(new URL(request.url).searchParams, definition);
    return json(await reportScreen(db, context, definition, options));
  } catch (error) {
    return errorResponse(error);
  }
}
