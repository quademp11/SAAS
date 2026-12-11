import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, requireBusiness } from "@/server/http";
import { createPublicLink, revokePublicLink } from "@/server/invoices";
import { brand } from "@/lib/brand";

type Params = { params: Promise<{ businessId: string; invoiceId: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId, invoiceId } = await params;
    const context = await requireBusiness(db, request, businessId, "invoices.share");
    const link = await createPublicLink(db, context, invoiceId);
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
