import { getCreditNote } from "@/server/credit-notes";
import { database } from "@/server/database";
import { errorResponse, json, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string; creditNoteId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId, creditNoteId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    return json({ creditNote: await getCreditNote(db, context, creditNoteId) });
  } catch (error) {
    return errorResponse(error);
  }
}
