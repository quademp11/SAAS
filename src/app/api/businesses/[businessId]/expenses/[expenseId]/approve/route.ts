import { database } from "@/server/database";
import { approveExpense } from "@/server/expenses";
import { assertSameOrigin, errorResponse, json, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string; expenseId: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, expenseId } = await params;
    const context = await requireBusiness(db, request, businessId, "expenses.approve");
    return json({ expense: await approveExpense(db, context, expenseId) });
  } catch (error) {
    return errorResponse(error);
  }
}
