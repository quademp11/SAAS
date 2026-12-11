import { getCustomerLedger } from "@/server/customer-ledger";
import { database } from "@/server/database";
import { errorResponse, json, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string; customerId: string }> };

/** One customer's statement: invoices charged, money and credits received. */
export async function GET(request: Request, context: Params) {
  try {
    const db = database();
    const { businessId, customerId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "business.read");
    return json({ ledger: await getCustomerLedger(db, ctx, customerId) });
  } catch (error) {
    return errorResponse(error);
  }
}
