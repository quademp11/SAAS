import { createCustomer, CUSTOMER_SORTS, listCustomers } from "@/server/customers";
import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, readJson, requireBusiness } from "@/server/http";
import { parseListParams } from "@/server/list-query";

export async function GET(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "business.read");
    const params = parseListParams(new URL(request.url), { sorts: CUSTOMER_SORTS, defaultSort: "name" });
    return json(await listCustomers(db, ctx, params));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "customers.write");
    const body = await readJson(request);
    const customer = await createCustomer(db, ctx, {
      name: typeof body.name === "string" ? body.name : "",
      phone: typeof body.phone === "string" ? body.phone : undefined,
      email: typeof body.email === "string" ? body.email : undefined,
      address: typeof body.address === "string" ? body.address : undefined,
      taxNumber: typeof body.taxNumber === "string" ? body.taxNumber : undefined,
      notes: typeof body.notes === "string" ? body.notes : undefined,
      creditLimitMinor: body.creditLimitMinor as number | undefined,
      paymentTermsDays: body.paymentTermsDays as number | undefined,
      tags: Array.isArray(body.tags) ? (body.tags as string[]) : undefined,
      customFields:
        typeof body.customFields === "object" && body.customFields !== null
          ? (body.customFields as Record<string, unknown>)
          : undefined,
    });
    return json({ customer }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
