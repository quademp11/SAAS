import { database } from "@/server/database";
import { publicInvoicePdf } from "@/server/documents";
import { errorResponse } from "@/server/http";
import { paperFrom, pdfResponse } from "@/server/pdf-response";

type Params = { params: Promise<{ token: string }> };

/**
 * The customer's copy. No session: the unguessable token is the whole
 * credential, and the database policy allows exactly this one invoice.
 */
export async function GET(request: Request, { params }: Params) {
  try {
    const { token } = await params;
    const bytes = await publicInvoicePdf(database(), token, paperFrom(request));
    return pdfResponse(bytes, `invoice-${token.slice(0, 8)}.pdf`);
  } catch (error) {
    return errorResponse(error);
  }
}
