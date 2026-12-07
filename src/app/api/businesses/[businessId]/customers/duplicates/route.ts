import { findCustomerDuplicates } from "@/server/customers";
import { database } from "@/server/database";
import { errorResponse, json, requireBusiness } from "@/server/http";

export async function GET(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "business.read");
    const url = new URL(request.url);
    const duplicates = await findCustomerDuplicates(db, ctx, {
      phone: url.searchParams.get("phone") ?? "",
      email: url.searchParams.get("email") ?? "",
      excludeId: url.searchParams.get("excludeId") ?? undefined,
    });
    return json({ duplicates });
  } catch (error) {
    return errorResponse(error);
  }
}
