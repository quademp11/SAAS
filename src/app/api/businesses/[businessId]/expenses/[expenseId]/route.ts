import { database } from "@/server/database";
import { getExpense } from "@/server/expenses";
import { errorResponse, json, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string; expenseId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId, expenseId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    return json({ expense: await getExpense(db, context, expenseId) });
  } catch (error) {
    return errorResponse(error);
  }
}
