import { database } from "@/server/database";
import { setTemplateActive } from "@/server/expense-recurring";
import { assertSameOrigin, errorResponse, json, readJson, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string; templateId: string }> };

export async function PATCH(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, templateId } = await params;
    const context = await requireBusiness(db, request, businessId, "expenses.write");
    const body = await readJson(request);
    const template = await setTemplateActive(db, context, templateId, body.active === true);
    return json({ template });
  } catch (error) {
    return errorResponse(error);
  }
}
