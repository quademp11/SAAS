import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, optionalString, readJson, requireBusiness } from "@/server/http";
import { finalizeInvoice } from "@/server/invoices";

type Params = { params: Promise<{ businessId: string; invoiceId: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, invoiceId } = await params;
    const context = await requireBusiness(db, request, businessId, "invoices.write");
    const body = await readJson(request);
    const invoice = await finalizeInvoice(db, context, invoiceId, optionalString(body, "idempotencyKey"), {
      overrideCreditLimit: body.overrideCreditLimit === true,
    });
    return json({ invoice });
  } catch (error) {
    return errorResponse(error);
  }
}
