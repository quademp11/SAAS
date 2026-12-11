import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, optionalString, readJson, requireBusiness } from "@/server/http";
import { emailInvoice } from "@/server/invoices";

type Params = { params: Promise<{ businessId: string; invoiceId: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, invoiceId } = await params;
    const context = await requireBusiness(db, request, businessId, "invoices.share");
    const body = await readJson(request);
    const days = body.expiresInDays;
    const expiresInDays = typeof days === "number" ? days : days === null ? null : undefined;
    const sent = await emailInvoice(db, context, invoiceId, optionalString(body, "to"), expiresInDays);
    return json({ queued: true, ...sent }, 202);
  } catch (error) {
    return errorResponse(error);
  }
}
