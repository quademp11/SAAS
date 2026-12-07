/**
 * Owner-managed reference data: categories, units and tags.
 *
 * Lists read all three in one round trip for their dropdowns, and any write that
 * names a tag creates it if it is missing, so a dropdown can offer "create" and
 * the next list shows it without a second endpoint or a page reload.
 */

import { recordAudit } from "./audit";
import { withTenant, type Db, type Tx } from "./db";
import { ValidationError } from "./errors";
import type { PermissionContext } from "./rbac";

export type CatalogKind = "categories" | "units" | "tags";

export type CatalogItem = { id: string; name: string; symbol?: string };

const TABLES: Record<CatalogKind, string> = {
  categories: "business_categories",
  units: "business_units",
  tags: "business_tags",
};

export function isCatalogKind(value: string): value is CatalogKind {
  return value in TABLES;
}

export type TaxRateOption = { id: string; name: string; rateBp: number };

export async function readCatalog(
  tx: Tx,
): Promise<Record<CatalogKind, CatalogItem[]> & { taxRates: TaxRateOption[] }> {
  const categories = await tx.query<{ id: string; name: string }>(
    `select id, name from business_categories order by name asc`,
  );
  const units = await tx.query<{ id: string; name: string; symbol: string }>(
    `select id, name, symbol from business_units order by name asc`,
  );
  const tags = await tx.query<{ id: string; name: string }>(`select id, name from business_tags order by name asc`);
  const taxRates = await tx.query<{ id: string; name: string; rateBp: number }>(
    `select id, name, rate_bp as "rateBp" from business_tax_rates order by rate_bp asc, name asc`,
  );
  return { categories, units, tags, taxRates };
}

export async function listCatalog(db: Db, context: PermissionContext) {
  return withTenant(db, context, readCatalog);
}

export async function createCatalogItem(
  db: Db,
  context: PermissionContext,
  kind: CatalogKind,
  input: { name: string; symbol?: string },
): Promise<CatalogItem> {
  const name = input.name.trim();
  if (name.length < 1) throw new ValidationError("Name is required");
  if (name.length > (kind === "units" ? 30 : 60)) throw new ValidationError("Name is too long");
  const symbol = (input.symbol ?? "").trim().slice(0, 12);

  return withTenant(db, context, async (tx) => {
    const table = TABLES[kind];
    const rows =
      kind === "units"
        ? await tx.query<{ id: string; name: string; symbol: string }>(
            `insert into ${table} (business_id, name, symbol) values ($1, $2, $3)
             on conflict (business_id, name) do update set symbol = excluded.symbol
             returning id, name, symbol`,
            [context.businessId, name, symbol],
          )
        : await tx.query<{ id: string; name: string }>(
            `insert into ${table} (business_id, name) values ($1, $2)
             on conflict (business_id, name) do update set name = excluded.name
             returning id, name`,
            [context.businessId, name],
          );

    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: `${kind}.create`,
      entity: kind,
      entityId: rows[0]!.id,
      after: { name, ...(kind === "units" ? { symbol } : {}) },
    });
    return rows[0]!;
  });
}

/**
 * Keep the tag text[] on a row consistent with the business tag list: every
 * named tag exists afterwards, and duplicates/blank names are collapsed.
 */
export async function normalizeTags(tx: Tx, businessId: string, input: unknown): Promise<string[]> {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new ValidationError("tags must be a list");
  if (input.length > 20) throw new ValidationError("At most 20 tags");
  const names: string[] = [];
  for (const raw of input) {
    const name = String(raw ?? "").trim();
    if (!name) continue;
    if (name.length > 40) throw new ValidationError("Tag names are at most 40 characters");
    if (!names.some((existing) => existing.toLowerCase() === name.toLowerCase())) names.push(name);
  }
  for (const name of names) {
    await tx.query(
      `insert into business_tags (business_id, name) values ($1, $2)
       on conflict (business_id, name) do nothing`,
      [businessId, name],
    );
  }
  return names;
}
