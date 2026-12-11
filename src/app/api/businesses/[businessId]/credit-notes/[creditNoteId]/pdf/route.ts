import { getCreditNote } from "@/server/credit-notes";
import { database } from "@/server/database";
import { creditNotePdf } from "@/server/documents";
import { errorResponse, requireBusiness } from "@/server/http";
import { paperFrom, pdfResponse } from "@/server/pdf-response";

type Params = { params: Promise<{ businessId: string; creditNoteId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId, creditNoteId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    const note = await getCreditNote(db, context, creditNoteId);
    const bytes = await creditNotePdf(db, context, creditNoteId, paperFrom(request));
    return pdfResponse(bytes, `credit-note-${note.number}.pdf`);
  } catch (error) {
    return errorResponse(error);
  }
}
