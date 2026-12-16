import { database } from "@/server/database";
import { errorResponse, json, requireBusiness } from "@/server/http";
import { ValidationError } from "@/server/errors";
import { reportDefinitionFrom, reportOptionsFromQuery } from "@/server/reports/api";
import { drillDownReport } from "@/server/reports/drilldown";

type Params = { params: Promise<{ businessId: string; reportId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId, reportId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    const definition = reportDefinitionFrom(reportId);
    const query = new URL(request.url).searchParams;
    const row = query.get("row")?.trim() ?? "";
    if (!row) throw new ValidationError("Choose a row to drill down");
    const options = reportOptionsFromQuery(query, definition);
    return json({ drillDown: await drillDownReport(db, context, definition, options, row) });
  } catch (error) {
    return errorResponse(error);
  }
}
