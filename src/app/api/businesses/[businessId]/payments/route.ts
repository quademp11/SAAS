import { database } from "@/server/database";
import { ValidationError } from "@/server/errors";
import { assertSameOrigin, errorResponse, json, optionalString, readJson, requireBusiness, stringField } from "@/server/http";
import { minorFrom } from "@/server/invoices";
import { createPayment, listPayments } from "@/server/payments";

type Params = { params: Promise<{ businessId: string }> };

function allocations(body: Record<string, unknown>) {
  if (body.allocations === undefined) return [];
  if (!Array.isArray(body.allocations)) throw new ValidationError("allocations must be an array");
  return body.allocations.map((entry, index) => {
    if (typeof entry !== "object" || entry === null) throw new ValidationError(`allocations[${index}] must be an object`);
    const allocation = entry as Record<string, unknown>;
    return {
      invoiceId: stringField(allocation, "invoiceId"),
      amountMinor: minorFrom(allocation.amountMinor, `allocations[${index}].amountMinor`),
    };
  });
}

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    return json({ payments: await listPayments(db, context) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "payments.write");
    const body = await readJson(request);
    const payment = await createPayment(db, context, {
      methodId: stringField(body, "methodId"),
      amountMinor: minorFrom(body.amountMinor, "amountMinor"),
      paidOn: optionalString(body, "paidOn"),
      reference: optionalString(body, "reference"),
      notes: optionalString(body, "notes"),
      customerId: optionalString(body, "customerId") ?? null,
      allocations: allocations(body),
      idempotencyKey: optionalString(body, "idempotencyKey"),
    });
    return json({ payment }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
