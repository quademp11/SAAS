import { database } from "@/server/database";
import { createTransfer, listTransfers } from "@/server/accounts";
import { assertSameOrigin, errorResponse, json, optionalString, readJson, requireBusiness, stringField } from "@/server/http";
import { minorFrom } from "@/server/invoices";

type Params = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    return json({ transfers: await listTransfers(db, context) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "accounts.manage");
    const body = await readJson(request);
    const transfer = await createTransfer(db, context, {
      fromAccountId: stringField(body, "fromAccountId"),
      toAccountId: stringField(body, "toAccountId"),
      amountMinor: minorFrom(body.amountMinor, "amountMinor"),
      transferredOn: optionalString(body, "transferredOn"),
      reference: optionalString(body, "reference"),
      idempotencyKey: optionalString(body, "idempotencyKey"),
    });
    return json({ transfer }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
