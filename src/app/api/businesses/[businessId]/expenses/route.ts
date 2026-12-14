import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, optionalString, readJson, requireBusiness } from "@/server/http";
import { minorFrom } from "@/server/invoices";
import { createExpense, listExpenses } from "@/server/expenses";

type Params = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    const search = new URL(request.url).searchParams;
    return json(await listExpenses(db, context, {
      from: search.get("from") ?? undefined,
      to: search.get("to") ?? undefined,
    }));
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
    const expense = await createExpense(db, context, {
      categoryId: typeof body.categoryId === "string" ? body.categoryId : "",
      amountMinor: minorFrom(body.amountMinor, "amountMinor"),
      spentOn: optionalString(body, "spentOn"),
      taxRateBp: typeof body.taxRateBp === "number" ? body.taxRateBp : 0,
      taxRecoverable: typeof body.taxRecoverable === "boolean" ? body.taxRecoverable : undefined,
      payee: optionalString(body, "payee"),
      description: optionalString(body, "description"),
      reference: optionalString(body, "reference"),
      notes: optionalString(body, "notes"),
      accountId: optionalString(body, "accountId"),
      idempotencyKey: optionalString(body, "idempotencyKey"),
    });
    return json({ expense }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
