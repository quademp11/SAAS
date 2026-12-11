import { database } from "@/server/database";
import { invoicePdf } from "@/server/documents";
import { errorResponse, requireBusiness } from "@/server/http";
import { getInvoice } from "@/server/invoices";
import { paperFrom, pdfResponse } from "@/server/pdf-response";

type Params = { params: Promise<{ businessId: string; invoiceId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId, invoiceId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    const invoice = await getInvoice(db, context, invoiceId);
    const bytes = await invoicePdf(db, context, invoiceId, paperFrom(request));
    return pdfResponse(bytes, `invoice-${invoice.number ?? invoice.id}.pdf`);
  } catch (error) {
    return errorResponse(error);
  }
}
