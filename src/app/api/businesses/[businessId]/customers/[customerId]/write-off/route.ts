import { writeOffCustomer } from "@/server/customer-ledger-actions";
import { database } from "@/server/database";
import { ValidationError } from "@/server/errors";
import { assertSameOrigin, errorResponse, json, optionalString, readJson, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string; customerId: string }> };

/** Write off bad debt with a reason; the journal entry posts in the same transaction. */
export async function POST(request: Request, context: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, customerId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "write_off.create");
    const body = await readJson(request);
    const amount = body.amountMinor;
    if (typeof amount !== "string" && typeof amount !== "number") {
      throw new ValidationError("amountMinor is required");
    }
    const writeOff = await writeOffCustomer(db, ctx, customerId, {
      amountMinor: amount,
      writtenOffOn: String(body.writtenOffOn ?? ""),
      reason: String(body.reason ?? ""),
      idempotencyKey: optionalString(body, "idempotencyKey"),
    });
    return json({ writeOff }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
