import { database } from "@/server/database";
import { errorResponse, json, requireBusiness } from "@/server/http";
import { accountStatementPdf, accountStatementXlsx } from "@/server/money-export";
import { pdfResponse } from "@/server/pdf-response";

type Params = { params: Promise<{ businessId: string; accountId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId, accountId } = await params;
    const context = await requireBusiness(db, request, businessId, "export.data");
    const format = new URL(request.url).searchParams.get("format") ?? "pdf";

    if (format === "xlsx") {
      const bytes = await accountStatementXlsx(db, context, accountId);
      return new Response(bytes as unknown as BodyInit, {
        headers: {
          "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "content-disposition": 'attachment; filename="account-statement.xlsx"',
          "cache-control": "no-store",
        },
      });
    }
    if (format !== "pdf") return json({ error: { code: "bad_request", message: "Format must be pdf or xlsx" } }, 400);
    return pdfResponse(await accountStatementPdf(db, context, accountId), "account-statement.pdf");
  } catch (error) {
    return errorResponse(error);
  }
}
