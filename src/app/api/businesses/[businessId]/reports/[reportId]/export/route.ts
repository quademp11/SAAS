import { database } from "@/server/database";
import { errorResponse, requireBusiness, streamBytes } from "@/server/http";
import { exportReport } from "@/server/report-export";
import { reportDefinitionFrom, reportOptionsFromQuery } from "@/server/reports/api";
import { publicRateLimit } from "@/server/public-rate-limit";

type Params = { params: Promise<{ businessId: string; reportId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId, reportId } = await params;
    const context = await requireBusiness(db, request, businessId, "export.data");
    const limited = publicRateLimit(`export:${context.userId}`);
    if (!limited.ok) {
      const response = new Response(JSON.stringify({ error: { code: "rate_limited", message: "Too many requests" } }), {
        status: 429,
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      });
      response.headers.set("retry-after", String((limited as { retryAfterSeconds: number }).retryAfterSeconds));
      return response;
    }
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
    return new Response(streamBytes(file.bytes), {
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
