import { database } from "@/server/database";
import { errorResponse, json, requireBusiness, streamBytes } from "@/server/http";
import { expenseListPdf, expenseListXlsx } from "@/server/money-export";
import { pdfResponse } from "@/server/pdf-response";

type Params = { params: Promise<{ businessId: string }> };

/** `?format=pdf` or `?format=xlsx`, behind the export permission. */
export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "export.data");
    const format = new URL(request.url).searchParams.get("format") ?? "pdf";

    if (format === "xlsx") {
      const bytes = await expenseListXlsx(db, context);
      return new Response(streamBytes(bytes), {
        headers: {
          "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "content-disposition": 'attachment; filename="expenses.xlsx"',
          "cache-control": "no-store",
        },
      });
    }
    if (format !== "pdf") return json({ error: { code: "bad_request", message: "Format must be pdf or xlsx" } }, 400);
    return pdfResponse(await expenseListPdf(db, context), "expenses.pdf");
  } catch (error) {
    return errorResponse(error);
  }
}
