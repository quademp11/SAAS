import { reverseWriteOff } from "@/server/customer-ledger-actions";
import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, optionalString, readJson, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string; customerId: string; writeOffId: string }> };

/** A write-off is reversed by a new linked row, never edited away. */
export async function POST(request: Request, context: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, customerId, writeOffId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "write_off.create");
    const body = await readJson(request);
    const reversal = await reverseWriteOff(db, ctx, customerId, writeOffId, {
      writtenOffOn: String(body.writtenOffOn ?? ""),
      reason: String(body.reason ?? ""),
      idempotencyKey: optionalString(body, "idempotencyKey"),
    });
    return json({ reversal }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
