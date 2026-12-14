import { database } from "@/server/database";
import { rejectExpense } from "@/server/expenses";
import { assertSameOrigin, errorResponse, json, optionalString, readJson, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string; expenseId: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, expenseId } = await params;
    const context = await requireBusiness(db, request, businessId, "expenses.approve");
    const body = await readJson(request).catch(() => ({}));
    return json({ expense: await rejectExpense(db, context, expenseId, optionalString(body, "reason")) });
  } catch (error) {
    return errorResponse(error);
  }
}
