import { listBusinesses } from "@/server/businesses";
import { database } from "@/server/database";
import { errorResponse, json, requireSession } from "@/server/http";

export async function GET(request: Request) {
  try {
    const db = database();
    const user = await requireSession(db, request);
    const businesses = await listBusinesses(db, user.id);
    return json({ user, businesses });
  } catch (error) {
    return errorResponse(error);
  }
}
