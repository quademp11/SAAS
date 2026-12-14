import { database } from "@/server/database";
import { listMoneyAccounts } from "@/server/accounts";
import { errorResponse, json, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    return json({ accounts: await listMoneyAccounts(db, context) });
  } catch (error) {
    return errorResponse(error);
  }
}
