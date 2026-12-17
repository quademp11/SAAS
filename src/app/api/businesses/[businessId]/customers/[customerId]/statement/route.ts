import { database } from "@/server/database";
import { errorResponse, json, requireBusiness, streamBytes } from "@/server/http";
import { pdfResponse } from "@/server/pdf-response";
import { customerStatementPdf, customerStatementXlsx } from "@/server/statement-export";

type Params = { params: Promise<{ businessId: string; customerId: string }> };

/** `?format=pdf` (default) or `?format=xlsx`. Both read the same ledger object. */
export async function GET(request: Request, context: Params) {
  try {
    const db = database();
    const { businessId, customerId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "export.data");
    const format = new URL(request.url).searchParams.get("format") ?? "pdf";

    if (format === "xlsx") {
      const bytes = await customerStatementXlsx(db, ctx, customerId);
      return new Response(streamBytes(bytes), {
        headers: {
          "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "content-disposition": 'attachment; filename="statement.xlsx"',
          "cache-control": "no-store",
        },
      });
    }

    if (format !== "pdf") return json({ error: { code: "bad_request", message: "Format must be pdf or xlsx" } }, 400);
    const bytes = await customerStatementPdf(db, ctx, customerId);
    return pdfResponse(bytes, "statement.pdf");
  } catch (error) {
    return errorResponse(error);
  }
}
