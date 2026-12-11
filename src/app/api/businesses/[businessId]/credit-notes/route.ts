import { createCreditNote, listCreditNotes } from "@/server/credit-notes";
import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, optionalString, readJson, requireBusiness, stringField } from "@/server/http";
import { parseLineInputs } from "@/server/invoice-input";

type Params = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    return json({ creditNotes: await listCreditNotes(db, context) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "credit_notes.write");
    const body = await readJson(request);
    const note = await createCreditNote(db, context, {
      invoiceId: stringField(body, "invoiceId"),
      issueDate: optionalString(body, "issueDate"),
      reason: stringField(body, "reason"),
      lines: parseLineInputs(body.lines),
      voidsInvoice: body.voidsInvoice === true,
      idempotencyKey: optionalString(body, "idempotencyKey"),
    });
    return json({ creditNote: note }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
