import { database } from "@/server/database";
import { accountStatement } from "@/server/accounts";
import { errorResponse, json, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string; accountId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId, accountId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    return json(await accountStatement(db, context, accountId));
  } catch (error) {
    return errorResponse(error);
  }
}
