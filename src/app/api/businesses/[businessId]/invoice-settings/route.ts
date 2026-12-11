import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, readJson, requireBusiness } from "@/server/http";
import { getInvoiceSettings, updateInvoiceSettings } from "@/server/invoice-settings";

type Params = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "settings.read");
    return json({ settings: await getInvoiceSettings(db, context) });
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
    const settings = await updateInvoiceSettings(db, context, {
      invoiceNumberFormat: body.invoiceNumberFormat,
      creditNoteNumberFormat: body.creditNoteNumberFormat,
      terms: body.terms,
      footer: body.footer,
      template: body.template,
      taxNumber: body.taxNumber,
      address: body.address,
      accounts: body.accounts,
    });
    return json({ settings });
  } catch (error) {
    return errorResponse(error);
  }
}
