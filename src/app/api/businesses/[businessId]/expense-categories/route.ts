import { database } from "@/server/database";
import { createExpenseCategory, listExpenseCategories } from "@/server/expenses";
import { assertSameOrigin, errorResponse, json, optionalString, readJson, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    return json({ categories: await listExpenseCategories(db, context) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "expenses.write");
    const body = await readJson(request);
    const category = await createExpenseCategory(db, context, {
      name: typeof body.name === "string" ? body.name : "",
      accountId: optionalString(body, "accountId"),
    });
    return json({ category }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
