import { database } from "@/server/database";
import { recordAccountOpeningBalance } from "@/server/accounts";
import { assertSameOrigin, errorResponse, json, optionalString, readJson, requireBusiness } from "@/server/http";
import { minorFrom } from "@/server/invoices";

type Params = { params: Promise<{ businessId: string; accountId: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, accountId } = await params;
    const context = await requireBusiness(db, request, businessId, "accounts.manage");
    const body = await readJson(request);
    const statement = await recordAccountOpeningBalance(db, context, accountId, {
      amountMinor: minorFrom(body.amountMinor, "amountMinor"),
      asOfDate: optionalString(body, "asOfDate"),
      idempotencyKey: optionalString(body, "idempotencyKey"),
    });
    return json({ statement }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
