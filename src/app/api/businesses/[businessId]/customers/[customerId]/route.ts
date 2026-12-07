import { getCustomer, setCustomerArchived, updateCustomer } from "@/server/customers";
import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, readJson, requireBusiness } from "@/server/http";

type Params = { params: Promise<{ businessId: string; customerId: string }> };

export async function GET(request: Request, context: Params) {
  try {
    const db = database();
    const { businessId, customerId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "business.read");
    return json({ customer: await getCustomer(db, ctx, customerId) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, context: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, customerId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "customers.write");
    const body = await readJson(request);
    const patch: Record<string, unknown> = {};
    for (const key of ["name", "phone", "email", "address", "taxNumber", "notes"] as const) {
      if (body[key] !== undefined) patch[key] = body[key];
    }
    for (const key of ["creditLimitMinor", "paymentTermsDays"] as const) {
      if (body[key] !== undefined) patch[key] = body[key];
    }
    if (body.tags !== undefined) patch.tags = body.tags;
    if (body.customFields !== undefined) patch.customFields = body.customFields;
    const customer = await updateCustomer(db, ctx, customerId, patch);
    return json({ customer });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, context: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, customerId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "customers.write");
    const customer = await setCustomerArchived(db, ctx, customerId, true);
    return json({ customer });
  } catch (error) {
    return errorResponse(error);
  }
}
