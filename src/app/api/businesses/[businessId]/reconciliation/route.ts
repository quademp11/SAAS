import { database } from "@/server/database";
import { errorResponse, json, requireBusiness } from "@/server/http";
import { reconcileBusiness } from "@/server/reconciliation";

type Params = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "ledger.read");
    return json({ report: await reconcileBusiness(db, context) });
  } catch (error) {
    return errorResponse(error);
  }
}
