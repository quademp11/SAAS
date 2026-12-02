import { addMember, listMembers } from "@/server/businesses";
import { database } from "@/server/database";
import {
  assertSameOrigin,
  errorResponse,
  json,
  readJson,
  requireBusiness,
  stringField,
} from "@/server/http";

type Params = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const { businessId } = await params;
    const db = database();
    const context = await requireBusiness(db, request, businessId, "member.read");
    return json({ members: await listMembers(db, context) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const { businessId } = await params;
    const db = database();
    const context = await requireBusiness(db, request, businessId, "member.invite");
    const body = await readJson(request);
    const member = await addMember(db, context, {
      email: stringField(body, "email"),
      role: stringField(body, "role"),
    });
    return json({ member }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
