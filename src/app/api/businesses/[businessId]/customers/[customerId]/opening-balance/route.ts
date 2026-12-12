import { recordOpeningBalance } from "@/server/customer-ledger-actions";
import { database } from "@/server/database";
import { ValidationError } from "@/server/errors";
import { assertSameOrigin, errorResponse, json, optionalString, readJson, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string; customerId: string }> };

/** Bring a customer's notebook balance into the books as one dated journal entry. */
export async function POST(request: Request, context: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, customerId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "ledger.post");
    const body = await readJson(request);
    const amount = body.amountMinor;
    if (typeof amount !== "string" && typeof amount !== "number") {
      throw new ValidationError("amountMinor is required");
    }
    const balance = await recordOpeningBalance(db, ctx, customerId, {
      amountMinor: amount,
      asOfDate: String(body.asOfDate ?? ""),
      reason: String(body.reason ?? ""),
      idempotencyKey: optionalString(body, "idempotencyKey"),
    });
    return json({ openingBalance: balance }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
