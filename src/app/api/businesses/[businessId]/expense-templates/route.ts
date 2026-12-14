import { database } from "@/server/database";
import { createTemplate, listTemplates, FREQUENCIES, type Frequency } from "@/server/expense-recurring";
import { ValidationError } from "@/server/errors";
import { assertSameOrigin, errorResponse, json, optionalString, readJson, requireBusiness } from "@/server/http";
import { minorFrom } from "@/server/invoices";

type Params = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    return json({ templates: await listTemplates(db, context) });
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
    const frequency = String(body.frequency ?? "") as Frequency;
    if (!FREQUENCIES.includes(frequency)) throw new ValidationError("Choose a frequency");
    const template = await createTemplate(db, context, {
      categoryId: typeof body.categoryId === "string" ? body.categoryId : "",
      amountMinor: minorFrom(body.amountMinor, "amountMinor"),
      frequency,
      accountId: optionalString(body, "accountId"),
      taxRateBp: typeof body.taxRateBp === "number" ? body.taxRateBp : 0,
      taxRecoverable: typeof body.taxRecoverable === "boolean" ? body.taxRecoverable : undefined,
      payee: optionalString(body, "payee"),
      description: optionalString(body, "description"),
      reference: optionalString(body, "reference"),
      notes: optionalString(body, "notes"),
      startsOn: optionalString(body, "startsOn"),
    });
    return json({ template }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
