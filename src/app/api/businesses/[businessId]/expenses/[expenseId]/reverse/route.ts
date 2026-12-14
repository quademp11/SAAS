import { database } from "@/server/database";
import { reverseExpense } from "@/server/expenses";
import { assertSameOrigin, errorResponse, json, optionalString, readJson, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string; expenseId: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, expenseId } = await params;
    const context = await requireBusiness(db, request, businessId, "expenses.write");
    const body = await readJson(request).catch(() => ({}));
    const expense = await reverseExpense(db, context, expenseId, {
      reversedOn: optionalString(body, "reversedOn"),
      reason: optionalString(body, "reason"),
    });
    return json({ expense }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
