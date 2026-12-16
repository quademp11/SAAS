import { database } from "@/server/database";
import { errorResponse, requireBusiness } from "@/server/http";
import { exportReport } from "@/server/report-export";
import { reportDefinitionFrom, reportOptionsFromQuery } from "@/server/reports/api";

type Params = { params: Promise<{ businessId: string; reportId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId, reportId } = await params;
    const context = await requireBusiness(db, request, businessId, "export.data");
    const definition = reportDefinitionFrom(reportId);
    const query = new URL(request.url).searchParams;
    const format = query.get("format")?.trim() || "pdf";
    if (format !== "pdf" && format !== "xlsx") {
      return new Response(JSON.stringify({ error: { code: "bad_request", message: "Format must be pdf or xlsx" } }), {
        status: 400,
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      });
    }
    const options = reportOptionsFromQuery(query, definition);
    const file = await exportReport(db, context, definition, options, format);
    return new Response(file.bytes as unknown as BodyInit, {
      status: 200,
      headers: {
        "content-type": file.contentType,
        "content-disposition": `attachment; filename="${file.filename}"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
