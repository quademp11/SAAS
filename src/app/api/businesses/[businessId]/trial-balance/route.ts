import { loadTrialBalance } from "@/server/ledger";
import { database } from "@/server/database";
import { errorResponse, json, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const { businessId } = await params;
    const db = database();
    const context = await requireBusiness(db, request, businessId, "ledger.read");
    return json({ accounts: await loadTrialBalance(db, context) });
  } catch (error) {
    return errorResponse(error);
  }
}
