import { draftReminder } from "@/server/customer-ledger-actions";
import { database } from "@/server/database";
import { ValidationError } from "@/server/errors";
import { assertSameOrigin, errorResponse, json, optionalString, readJson, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string; customerId: string }> };

/**
 * Draft a payment reminder. WhatsApp returns a ready link; email is queued for
 * the cron worker. Neither is sent inside this request.
 */
export async function POST(request: Request, context: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, customerId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "invoices.share");
    const body = await readJson(request);
    const channel = body.channel;
    if (channel !== "email" && channel !== "whatsapp") throw new ValidationError("Channel must be email or whatsapp");
    const reminder = await draftReminder(db, ctx, customerId, { channel, to: optionalString(body, "to") });
    return json({ reminder }, 202);
  } catch (error) {
    return errorResponse(error);
  }
}
