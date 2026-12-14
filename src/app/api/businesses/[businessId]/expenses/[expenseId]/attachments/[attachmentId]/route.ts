import { database } from "@/server/database";
import { readAttachment } from "@/server/expense-attachments";
import { errorResponse, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string; expenseId: string; attachmentId: string }> };

/**
 * The only way to read an attachment. Tenant membership and `business.read` are
 * checked before the file is opened, so a leaked storage key is not enough.
 */
export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId, expenseId, attachmentId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    const file = await readAttachment(db, context, expenseId, attachmentId);
    const name = file.filename.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 100) || "attachment";
    return new Response(file.bytes as unknown as BodyInit, {
      headers: {
        "content-type": file.contentType,
        "content-disposition": `attachment; filename="${name}"`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
