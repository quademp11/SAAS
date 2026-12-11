import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, requireBusiness } from "@/server/http";
import { createPublicLink, revokePublicLink } from "@/server/invoices";
import { brand } from "@/lib/brand";
import { readJson } from "@/server/http";

type Params = { params: Promise<{ businessId: string; invoiceId: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, invoiceId } = await params;
    const context = await requireBusiness(db, request, businessId, "invoices.share");
    // The body is optional: no body means a link that lives until revoked.
    const body = await readJson(request).catch(() => ({}) as Record<string, unknown>);
    const days = body.expiresInDays;
    const expiresInDays = typeof days === "number" ? days : days === null ? null : undefined;
    const link = await createPublicLink(db, context, invoiceId, expiresInDays);
    return json({ link: { ...link, url: `${brand.urls.app}${link.path}` } }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, invoiceId } = await params;
    const context = await requireBusiness(db, request, businessId, "invoices.share");
    await revokePublicLink(db, context, invoiceId);
    return json({ revoked: true });
  } catch (error) {
    return errorResponse(error);
  }
}
