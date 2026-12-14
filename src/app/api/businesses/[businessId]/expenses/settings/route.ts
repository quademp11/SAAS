import { database } from "@/server/database";
import { expenseApprovalThreshold, updateExpenseSettings } from "@/server/expenses";
import { assertSameOrigin, errorResponse, json, readJson, requireBusiness } from "@/server/http";
import { minorFrom } from "@/server/invoices";

type Params = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "settings.read");
    return json(await expenseApprovalThreshold(db, context));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "settings.update");
    const body = await readJson(request);
    await updateExpenseSettings(db, context, {
      approvalThresholdMinor:
        body.approvalThresholdMinor === undefined ? undefined : minorFrom(body.approvalThresholdMinor, "approvalThresholdMinor"),
      taxRecoverable: typeof body.taxRecoverable === "boolean" ? body.taxRecoverable : undefined,
    });
    return json(await expenseApprovalThreshold(db, context));
  } catch (error) {
    return errorResponse(error);
  }
}
