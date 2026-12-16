/**
 * Saved list views: a named filter/sort shape for one screen, private to the
 * member who saved it. The query is opaque JSON but capped, so a view cannot be
 * used to smuggle a large payload into the list parser.
 */

import { withTenant, type Db } from "./db";
import { NotFoundError, ValidationError } from "./errors";
import type { PermissionContext } from "./rbac";

export type SavedScreen = "customers" | "products" | "suppliers" | "reports";
export type SavedView = { id: string; screen: SavedScreen; name: string; query: Record<string, string>; createdAt: string };

export function isSavedScreen(value: string): value is SavedScreen {
  return ["customers", "products", "suppliers", "reports"].includes(value);
}

export function cleanViewQuery(input: unknown): Record<string, string> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new ValidationError("A view needs a query object");
  }
  const entries = Object.entries(input as Record<string, unknown>);
  if (entries.length > 12) throw new ValidationError("A view has at most 12 fields");
  const query: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (!/^[a-zA-Z]{1,20}$/.test(key)) throw new ValidationError(`Unknown view field "${key}"`);
    const text = String(value ?? "").slice(0, 100);
    if (text) query[key] = text;
  }
  return query;
}

export async function listViews(db: Db, context: PermissionContext, screen: SavedScreen): Promise<SavedView[]> {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{
      id: string;
      screen: SavedScreen;
      name: string;
      query: Record<string, string>;
      created_at: Date | string;
    }>(
      `select id, screen, name, query, created_at from saved_views
        where user_id = $1 and screen = $2 order by name asc`,
      [context.userId, screen],
    );
    return rows.map((row) => ({
      id: row.id,
      screen: row.screen,
      name: row.name,
      query: row.query ?? {},
      createdAt: new Date(row.created_at).toISOString(),
    }));
  });
}

export async function saveView(
  db: Db,
  context: PermissionContext,
  screen: SavedScreen,
  input: { name: string; query: unknown },
): Promise<SavedView> {
  const name = String(input.name ?? "").trim();
  if (name.length < 1 || name.length > 60) throw new ValidationError("A view name is 1–60 characters");
  const query = cleanViewQuery(input.query);

  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{
      id: string;
      screen: SavedScreen;
      name: string;
      query: Record<string, string>;
      created_at: Date | string;
    }>(
      `insert into saved_views (business_id, user_id, screen, name, query)
       values ($1, $2, $3, $4, $5::jsonb)
       on conflict (business_id, user_id, screen, name) do update set query = excluded.query
       returning id, screen, name, query, created_at`,
      [context.businessId, context.userId, screen, name, JSON.stringify(query)],
    );
    const row = rows[0]!;
    return {
      id: row.id,
      screen: row.screen,
      name: row.name,
      query: row.query ?? {},
      createdAt: new Date(row.created_at).toISOString(),
    };
  });
}

export async function deleteView(db: Db, context: PermissionContext, id: string): Promise<void> {
  await withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ id: string }>(
      `delete from saved_views where id = $1 and user_id = $2 returning id`,
      [id, context.userId],
    );
    if (!rows[0]) throw new NotFoundError("View not found");
  });
}
