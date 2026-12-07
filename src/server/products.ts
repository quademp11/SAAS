/**
 * Products and services: list, create, edit, archive, variants and stock flag.
 *
 * Money is integer minor units end to end. A SKU is unique inside one business
 * (the database enforces it; empty SKUs are allowed), a category, unit and tax
 * rate must be rows this business owns, and custom fields are validated against
 * the owner's definitions. Archive never deletes: invoice lines and stock history
 * keep pointing at the row.
 */

import { recordAudit } from "./audit";
import { normalizeTags } from "./catalog";
import { withTenant, type Db, type Tx } from "./db";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { readFieldDefinitions, validateCustomFields, type FieldDefinition } from "./fields";
import { likePattern, offsetFor, type ListParams } from "./list-query";
import type { PermissionContext } from "./rbac";

export type Variant = { name: string; sku?: string; priceMinor?: number };

export type ProductInput = {
  name: string;
  sku?: string;
  barcode?: string;
  categoryId?: string | null;
  unit?: string;
  priceMinor?: number;
  costMinor?: number;
  taxRateId?: string | null;
  trackStock?: boolean;
  variants?: Variant[];
  tags?: string[];
  customFields?: Record<string, unknown>;
};

export type Product = {
  id: string;
  name: string;
  sku: string;
  barcode: string;
  categoryId: string | null;
  categoryName: string | null;
  unit: string;
  priceMinor: number;
  costMinor: number;
  taxRateId: string | null;
  taxRateName: string | null;
  trackStock: boolean;
  variants: Variant[];
  tags: string[];
  customFields: Record<string, unknown>;
  archivedAt: string | null;
  createdAt: string;
};

const SORTS = {
  name: "lower(p.name)",
  sku: "lower(p.sku)",
  price_minor: "p.price_minor",
  cost_minor: "p.cost_minor",
  created_at: "p.created_at",
} as const;

export const PRODUCT_SORTS = Object.keys(SORTS) as (keyof typeof SORTS)[];

type ProductRow = {
  id: string;
  name: string;
  sku: string;
  barcode: string;
  category_id: string | null;
  category_name: string | null;
  unit: string;
  price_minor: string | number;
  cost_minor: string | number;
  tax_rate_id: string | null;
  tax_rate_name: string | null;
  track_stock: boolean;
  variants: Variant[] | null;
  tags: string[] | null;
  custom_fields: Record<string, unknown> | null;
  archived_at: Date | string | null;
  created_at: Date | string;
};

const SELECT = `select p.id, p.name, p.sku, p.barcode, p.category_id, c.name as category_name,
                       p.unit, p.price_minor, p.cost_minor, p.tax_rate_id, t.name as tax_rate_name,
                       p.track_stock, p.variants, p.tags, p.custom_fields, p.archived_at, p.created_at
                  from products p
                  left join business_categories c on c.id = p.category_id
                  left join business_tax_rates t on t.id = p.tax_rate_id`;

function toProduct(row: ProductRow): Product {
  return {
    id: row.id,
    name: row.name,
    sku: row.sku,
    barcode: row.barcode,
    categoryId: row.category_id,
    categoryName: row.category_name,
    unit: row.unit,
    priceMinor: Number(row.price_minor),
    costMinor: Number(row.cost_minor),
    taxRateId: row.tax_rate_id,
    taxRateName: row.tax_rate_name,
    trackStock: row.track_stock,
    variants: row.variants ?? [],
    tags: row.tags ?? [],
    customFields: row.custom_fields ?? {},
    archivedAt: row.archived_at ? new Date(row.archived_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

function text(value: unknown, label: string, max: number): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new ValidationError(`${label} must be text`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new ValidationError(`${label} is at most ${max} characters`);
  return trimmed;
}

function minor(value: unknown, label: string): number {
  if (value === undefined || value === null || value === "") return 0;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > 1_000_000_000_00) {
    throw new ValidationError(`${label} must be a whole number of minor units`);
  }
  return number;
}

function cleanVariants(input: unknown): Variant[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new ValidationError("Variants must be a list");
  if (input.length > 20) throw new ValidationError("At most 20 variants");
  return input.map((raw) => {
    if (typeof raw !== "object" || raw === null) throw new ValidationError("Each variant needs a name");
    const variant = raw as Record<string, unknown>;
    const name = text(variant.name, "Variant name", 60);
    if (!name) throw new ValidationError("Each variant needs a name");
    const sku = text(variant.sku, "Variant SKU", 40);
    const priceMinor =
      variant.priceMinor === undefined || variant.priceMinor === null || variant.priceMinor === ""
        ? undefined
        : minor(variant.priceMinor, "Variant price");
    return { name, ...(sku ? { sku } : {}), ...(priceMinor === undefined ? {} : { priceMinor }) };
  });
}

type CleanProduct = {
  name: string;
  sku: string;
  barcode: string;
  categoryId: string | null;
  unit: string;
  priceMinor: number;
  costMinor: number;
  taxRateId: string | null;
  trackStock: boolean;
  variants: Variant[];
  customFields: Record<string, string | number | boolean>;
};

async function cleanInput(
  tx: Tx,
  businessId: string,
  input: ProductInput,
  definitions: readonly FieldDefinition[],
): Promise<CleanProduct> {
  const name = text(input.name, "Name", 120);
  if (!name) throw new ValidationError("A product needs a name");

  const categoryId = input.categoryId ? String(input.categoryId) : null;
  if (categoryId) {
    const found = await tx.query<{ id: string }>(`select id from business_categories where id = $1`, [categoryId]);
    if (!found[0]) throw new ValidationError("Choose a category this business owns");
  }

  const unit = text(input.unit, "Unit", 30);
  if (unit) {
    const found = await tx.query<{ id: string }>(`select id from business_units where name = $1`, [unit]);
    if (!found[0]) throw new ValidationError(`Unknown unit: ${unit}`);
  }

  const taxRateId = input.taxRateId ? String(input.taxRateId) : null;
  if (taxRateId) {
    const found = await tx.query<{ id: string }>(`select id from business_tax_rates where id = $1`, [taxRateId]);
    if (!found[0]) throw new ValidationError("Choose a tax rate this business owns");
  }

  return {
    name,
    sku: text(input.sku, "SKU", 40),
    barcode: text(input.barcode, "Barcode", 60),
    categoryId,
    unit,
    priceMinor: minor(input.priceMinor, "Price"),
    costMinor: minor(input.costMinor, "Cost"),
    taxRateId,
    trackStock: Boolean(input.trackStock),
    variants: cleanVariants(input.variants),
    customFields: validateCustomFields(definitions, input.customFields),
  };
}

export async function listProducts(
  db: Db,
  context: PermissionContext,
  params: ListParams,
): Promise<{ rows: Product[]; total: number; page: number; pageSize: number }> {
  return withTenant(db, context, async (tx) => {
    const where: string[] = ["p.business_id = $1"];
    const values: unknown[] = [context.businessId];
    if (params.archived === "active") where.push("p.archived_at is null");
    if (params.archived === "archived") where.push("p.archived_at is not null");
    if (params.q) {
      values.push(likePattern(params.q));
      where.push(`(p.name ilike $${values.length} or p.sku ilike $${values.length} or p.barcode ilike $${values.length})`);
    }
    if (params.tag) {
      values.push(params.tag);
      where.push(`$${values.length} = any(p.tags)`);
    }
    if (params.categoryId) {
      values.push(params.categoryId);
      where.push(`p.category_id = $${values.length}`);
    }
    const filter = where.join(" and ");

    const count = await tx.query<{ total: string }>(`select count(*)::text as total from products p where ${filter}`, values);
    const rows = await tx.query<ProductRow>(
      `${SELECT} where ${filter}
        order by ${SORTS[params.sort as keyof typeof SORTS] ?? SORTS.name} ${params.dir}, p.id
        limit ${params.pageSize} offset ${offsetFor(params)}`,
      values,
    );
    return {
      rows: rows.map(toProduct),
      total: Number(count[0]?.total ?? 0),
      page: params.page,
      pageSize: params.pageSize,
    };
  });
}

export async function allProducts(db: Db, context: PermissionContext, params: ListParams): Promise<Product[]> {
  const first = await listProducts(db, context, { ...params, page: 1, pageSize: 200 });
  const rows = [...first.rows];
  const pages = Math.ceil(first.total / 200);
  for (let page = 2; page <= Math.min(pages, 100); page += 1) {
    rows.push(...(await listProducts(db, context, { ...params, page, pageSize: 200 })).rows);
  }
  return rows;
}

async function readRow(tx: Tx, id: string): Promise<ProductRow> {
  const rows = await tx.query<ProductRow>(`${SELECT} where p.id = $1`, [id]);
  if (!rows[0]) throw new NotFoundError("Product not found");
  return rows[0];
}

export async function getProduct(db: Db, context: PermissionContext, id: string): Promise<Product> {
  return withTenant(db, context, async (tx) => toProduct(await readRow(tx, id)));
}

export async function createProduct(db: Db, context: PermissionContext, input: ProductInput): Promise<Product> {
  return withTenant(db, context, async (tx) => {
    const definitions = await readFieldDefinitions(tx, "product");
    const cleaned = await cleanInput(tx, context.businessId, input, definitions);
    const tags = input.tags ? await normalizeTags(tx, context.businessId, input.tags) : [];
    let rows: ProductRow[];
    try {
      rows = await tx.query<ProductRow>(
        `insert into products
           (business_id, name, sku, barcode, category_id, unit, price_minor, cost_minor, tax_rate_id,
            track_stock, variants, tags, custom_fields)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13::jsonb)
         returning id, name, sku, barcode, category_id, null::text as category_name, unit,
                   price_minor, cost_minor, tax_rate_id, null::text as tax_rate_name, track_stock,
                   variants, tags, custom_fields, archived_at, created_at`,
        [
          context.businessId,
          cleaned.name,
          cleaned.sku,
          cleaned.barcode,
          cleaned.categoryId,
          cleaned.unit,
          cleaned.priceMinor,
          cleaned.costMinor,
          cleaned.taxRateId,
          cleaned.trackStock,
          JSON.stringify(cleaned.variants),
          tags,
          JSON.stringify(cleaned.customFields),
        ],
      );
    } catch (error) {
      if (isUnique(error)) throw new ConflictError("Another product already uses that SKU");
      throw error;
    }
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "product.create",
      entity: "product",
      entityId: rows[0]!.id,
      after: { name: cleaned.name, sku: cleaned.sku, priceMinor: cleaned.priceMinor },
    });
    return toProduct(await readRow(tx, rows[0]!.id));
  });
}

export async function updateProduct(
  db: Db,
  context: PermissionContext,
  id: string,
  patch: Partial<ProductInput>,
): Promise<Product> {
  return withTenant(db, context, async (tx) => {
    const before = toProduct(await readRow(tx, id));
    const definitions = await readFieldDefinitions(tx, "product");
    const merged: ProductInput = {
      name: patch.name ?? before.name,
      sku: patch.sku ?? before.sku,
      barcode: patch.barcode ?? before.barcode,
      categoryId: patch.categoryId === undefined ? before.categoryId : patch.categoryId,
      unit: patch.unit ?? before.unit,
      priceMinor: patch.priceMinor ?? before.priceMinor,
      costMinor: patch.costMinor ?? before.costMinor,
      taxRateId: patch.taxRateId === undefined ? before.taxRateId : patch.taxRateId,
      trackStock: patch.trackStock ?? before.trackStock,
      variants: patch.variants ?? before.variants,
      tags: patch.tags ?? before.tags,
      customFields: patch.customFields ?? before.customFields,
    };
    const cleaned = await cleanInput(tx, context.businessId, merged, definitions);
    const tags = await normalizeTags(tx, context.businessId, merged.tags);
    try {
      await tx.query(
        `update products
            set name = $2, sku = $3, barcode = $4, category_id = $5, unit = $6, price_minor = $7,
                cost_minor = $8, tax_rate_id = $9, track_stock = $10, variants = $11::jsonb,
                tags = $12, custom_fields = $13::jsonb
          where id = $1`,
        [
          id,
          cleaned.name,
          cleaned.sku,
          cleaned.barcode,
          cleaned.categoryId,
          cleaned.unit,
          cleaned.priceMinor,
          cleaned.costMinor,
          cleaned.taxRateId,
          cleaned.trackStock,
          JSON.stringify(cleaned.variants),
          tags,
          JSON.stringify(cleaned.customFields),
        ],
      );
    } catch (error) {
      if (isUnique(error)) throw new ConflictError("Another product already uses that SKU");
      throw error;
    }
    const after = toProduct(await readRow(tx, id));
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "product.update",
      entity: "product",
      entityId: id,
      before,
      after,
    });
    return after;
  });
}

export async function setProductArchived(
  db: Db,
  context: PermissionContext,
  id: string,
  archived: boolean,
): Promise<Product> {
  return withTenant(db, context, async (tx) => {
    const before = toProduct(await readRow(tx, id));
    await tx.query(
      `update products set archived_at = ${archived ? "now()" : "null"}, active = $2 where id = $1`,
      [id, !archived],
    );
    const after = toProduct(await readRow(tx, id));
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: archived ? "product.archive" : "product.restore",
      entity: "product",
      entityId: id,
      before: { archivedAt: before.archivedAt },
      after: { archivedAt: after.archivedAt },
    });
    return after;
  });
}

export async function bulkProducts(
  db: Db,
  context: PermissionContext,
  input: { ids: unknown; action: string },
): Promise<{ changed: number }> {
  if (!Array.isArray(input.ids) || input.ids.length === 0) throw new ValidationError("Choose at least one product");
  if (input.ids.length > 200) throw new ValidationError("At most 200 rows at a time");
  const ids = input.ids.map((id) => String(id));
  if (!["archive", "restore"].includes(input.action)) throw new ValidationError("Unknown bulk action");

  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ id: string }>(
      `update products
          set archived_at = ${input.action === "archive" ? "now()" : "null"}, active = $2
        where id = any($1::uuid[])
        returning id`,
      [ids, input.action === "restore"],
    );
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: `product.bulk_${input.action}`,
      entity: "product",
      after: { ids: rows.map((row) => row.id) },
    });
    return { changed: rows.length };
  });
}

/** Row insert reused by the importer. */
export async function insertImportedProduct(
  tx: Tx,
  businessId: string,
  input: ProductInput,
  importId: string,
): Promise<string> {
  const definitions = await readFieldDefinitions(tx, "product");
  const cleaned = await cleanInput(tx, businessId, input, definitions);
  const tags = input.tags ? await normalizeTags(tx, businessId, input.tags) : [];
  const rows = await tx.query<{ id: string }>(
    `insert into products
       (business_id, name, sku, barcode, category_id, unit, price_minor, cost_minor, tax_rate_id,
        track_stock, variants, tags, custom_fields, import_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13::jsonb, $14)
     returning id`,
    [
      businessId,
      cleaned.name,
      cleaned.sku,
      cleaned.barcode,
      cleaned.categoryId,
      cleaned.unit,
      cleaned.priceMinor,
      cleaned.costMinor,
      cleaned.taxRateId,
      cleaned.trackStock,
      JSON.stringify(cleaned.variants),
      tags,
      JSON.stringify(cleaned.customFields),
      importId,
    ],
  );
  return rows[0]!.id;
}

function isUnique(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505";
}

/** Import validation wants the same checks without writing a row. */
export const productInternals = { cleanInput };
