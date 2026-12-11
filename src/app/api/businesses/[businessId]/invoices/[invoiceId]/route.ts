import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, optionalString, readJson, requireBusiness } from "@/server/http";
import { parseDocumentDiscount, parseLineInputs } from "@/server/invoice-input";
import { getInvoice, updateDraft } from "@/server/invoices";

type Params = { params: Promise<{ businessId: string; invoiceId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId, invoiceId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    return json({ invoice: await getInvoice(db, context, invoiceId) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, invoiceId } = await params;
    const context = await requireBusiness(db, request, businessId, "invoices.write");
    const body = await readJson(request);
    const invoice = await updateDraft(db, context, invoiceId, {
      customerId: optionalString(body, "customerId") ?? null,
      issueDate: optionalString(body, "issueDate"),
      dueDate: optionalString(body, "dueDate") ?? null,
      paymentTermsDays: typeof body.paymentTermsDays === "number" ? body.paymentTermsDays : undefined,
      notes: optionalString(body, "notes"),
      taxInclusive: body.taxInclusive === true,
      discount: parseDocumentDiscount(body.discount),
      lines: parseLineInputs(body.lines),
    });
    return json({ invoice });
  } catch (error) {
    return errorResponse(error);
  }
}
