import { database } from "@/server/database";
import { runDueTemplates } from "@/server/expense-recurring";
import { errorResponse, json } from "@/server/http";
import { ValidationError } from "@/server/errors";
import { assertExpenseCronSecret, EXPENSE_CRON_HEADER } from "@/server/expense-recurring";

type Params = { params: Promise<{ businessId: string }> };

/**
 * Called by a scheduler, not by a browser. The secret header is the only
 * authentication; without it the route answers 403. A run is idempotent per
 * template and period, so a retry cannot create a second expense.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    assertExpenseCronSecret(request.headers.get(EXPENSE_CRON_HEADER));
    const db = database();
    const { businessId } = await params;
    if (!/^[0-9a-f-]{36}$/.test(businessId)) throw new ValidationError("Business id is not valid");
    const asOf = new URL(request.url).searchParams.get("asOf") ?? undefined;
    return json(await runDueTemplates(db, businessId, asOf));
  } catch (error) {
    return errorResponse(error);
  }
}
