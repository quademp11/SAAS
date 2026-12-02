import { changeMemberRole } from "@/server/businesses";
import { database } from "@/server/database";
import {
  assertSameOrigin,
  errorResponse,
  json,
  readJson,
  requireBusiness,
  stringField,
} from "@/server/http";

type Params = { params: Promise<{ businessId: string; userId: string }> };

export async function PATCH(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const { businessId, userId } = await params;
    const db = database();
    const context = await requireBusiness(db, request, businessId, "member.role.change");
    const body = await readJson(request);
    const change = await changeMemberRole(db, context, userId, stringField(body, "role"));
    return json({ change });
  } catch (error) {
    return errorResponse(error);
  }
}
