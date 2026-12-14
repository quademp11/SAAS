import { database } from "@/server/database";
import { listAttachments, saveAttachment } from "@/server/expense-attachments";
import { ValidationError } from "@/server/errors";
import { assertSameOrigin, errorResponse, json, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string; expenseId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId, expenseId } = await params;
    const context = await requireBusiness(db, request, businessId, "business.read");
    return json({ attachments: await listAttachments(db, context, expenseId) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, expenseId } = await params;
    const context = await requireBusiness(db, request, businessId, "expenses.write");

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ValidationError("Send the file as multipart form data");
    }
    const file = form.get("file");
    if (!(file instanceof File)) throw new ValidationError("Choose a file to attach");

    const attachment = await saveAttachment(db, context, expenseId, {
      filename: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
    return json({ attachment }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
