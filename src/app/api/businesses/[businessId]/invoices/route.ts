import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, optionalString, readJson, requireBusiness } from "@/server/http";
import { parseDocumentDiscount, parseLineInputs } from "@/server/invoice-input";
import { createDraft, listInvoices } from "@/server/invoices";

type Params = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    const url = new URL(request.url);
    const invoices = await listInvoices(db, context, {
      status: url.searchParams.get("status") ?? undefined,
      query: url.searchParams.get("q") ?? undefined,
      limit: Number(url.searchParams.get("limit") ?? 100),
    });
    return json({ invoices });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "invoices.write");
    const body = await readJson(request);
    const invoice = await createDraft(db, context, {
      customerId: optionalString(body, "customerId") ?? null,
      issueDate: optionalString(body, "issueDate"),
      dueDate: optionalString(body, "dueDate") ?? null,
      paymentTermsDays: typeof body.paymentTermsDays === "number" ? body.paymentTermsDays : undefined,
      notes: optionalString(body, "notes"),
      taxInclusive: body.taxInclusive === true,
      series: optionalString(body, "series"),
      discount: parseDocumentDiscount(body.discount),
      lines: parseLineInputs(body.lines),
      idempotencyKey: optionalString(body, "idempotencyKey"),
    });
    return json({ invoice }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
