import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, optionalString, readJson, requireBusiness } from "@/server/http";
import { reversePayment } from "@/server/payments";

type Params = { params: Promise<{ businessId: string; paymentId: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, paymentId } = await params;
    const context = await requireBusiness(db, request, businessId, "payments.write");
    const body = await readJson(request);
    const payment = await reversePayment(db, context, paymentId, {
      paidOn: optionalString(body, "paidOn"),
      reason: optionalString(body, "reason"),
      idempotencyKey: optionalString(body, "idempotencyKey"),
    });
    return json({ payment }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
