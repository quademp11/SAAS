import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, readJson, requireBusiness } from "@/server/http";
import { isSavedScreen, listViews, saveView } from "@/server/views";

export async function GET(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "business.read");
    const screen = new URL(request.url).searchParams.get("screen") ?? "customers";
    if (!isSavedScreen(screen)) return json({ error: "Unknown screen" }, 400);
    return json({ views: await listViews(db, ctx, screen) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "business.read");
    const body = await readJson(request);
    const screen = String(body.screen ?? "");
    if (!isSavedScreen(screen)) return json({ error: "Unknown screen" }, 400);
    const view = await saveView(db, ctx, screen, { name: String(body.name ?? ""), query: body.query });
    return json({ view }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
