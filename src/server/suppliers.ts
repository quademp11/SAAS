/**
 * Suppliers, basic by design: enough to list, search and pick one on a future
 * purchase. Same tenancy and archive rules as customers and products.
 */

import { recordAudit } from "./audit";
import { withTenant, type Db } from "./db";
import { NotFoundError, ValidationError } from "./errors";
import { likePattern, offsetFor, type ListParams } from "./list-query";
import type { PermissionContext } from "./rbac";

export type Supplier = {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  archivedAt: string | null;
  createdAt: string;
};

export type SupplierInput = {
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  notes?: string;
};

const SORTS = { name: "lower(name)", created_at: "created_at" } as const;
export const SUPPLIER_SORTS = Object.keys(SORTS) as (keyof typeof SORTS)[];

type Row = {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  archived_at: Date | string | null;
  created_at: Date | string;
};

const toSupplier = (row: Row): Supplier => ({
  id: row.id,
  name: row.name,
  phone: row.phone,
  email: row.email,
  address: row.address,
  notes: row.notes,
  archivedAt: row.archived_at ? new Date(row.archived_at).toISOString() : null,
  createdAt: new Date(row.created_at).toISOString(),
});

const SELECT = `select id, name, phone, email, address, notes, archived_at, created_at from suppliers`;

function text(value: unknown, label: string, max: number): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new ValidationError(`${label} must be text`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new ValidationError(`${label} is at most ${max} characters`);
  return trimmed;
}

function clean(input: SupplierInput) {
  const name = text(input.name, "Name", 120);
  if (!name) throw new ValidationError("A supplier needs a name");
  const email = text(input.email, "Email", 160);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ValidationError("Email is not a valid address");
  return {
    name,
    phone: text(input.phone, "Phone", 40),
    email,
    address: text(input.address, "Address", 400),
    notes: text(input.notes, "Notes", 2000),
  };
}

export async function listSuppliers(
  db: Db,
  context: PermissionContext,
  params: ListParams,
): Promise<{ rows: Supplier[]; total: number; page: number; pageSize: number }> {
  return withTenant(db, context, async (tx) => {
    const where = ["business_id = $1"];
    const values: unknown[] = [context.businessId];
    if (params.archived === "active") where.push("archived_at is null");
    if (params.archived === "archived") where.push("archived_at is not null");
    if (params.q) {
      values.push(likePattern(params.q));
      where.push(`(name ilike $${values.length} or phone ilike $${values.length} or email ilike $${values.length})`);
    }
    const filter = where.join(" and ");
    const count = await tx.query<{ total: string }>(`select count(*)::text as total from suppliers where ${filter}`, values);
    const rows = await tx.query<Row>(
      `${SELECT} where ${filter}
        order by ${SORTS[params.sort as keyof typeof SORTS] ?? SORTS.name} ${params.dir}, id
        limit ${params.pageSize} offset ${offsetFor(params)}`,
      values,
    );
    return { rows: rows.map(toSupplier), total: Number(count[0]?.total ?? 0), page: params.page, pageSize: params.pageSize };
  });
}

export async function allSuppliers(db: Db, context: PermissionContext, params: ListParams): Promise<Supplier[]> {
  const first = await listSuppliers(db, context, { ...params, page: 1, pageSize: 200 });
  const rows = [...first.rows];
  const pages = Math.ceil(first.total / 200);
  for (let page = 2; page <= Math.min(pages, 100); page += 1) {
    rows.push(...(await listSuppliers(db, context, { ...params, page, pageSize: 200 })).rows);
  }
  return rows;
}

export async function createSupplier(db: Db, context: PermissionContext, input: SupplierInput): Promise<Supplier> {
  const cleaned = clean(input);
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<Row>(
      `insert into suppliers (business_id, name, phone, email, address, notes)
       values ($1, $2, $3, $4, $5, $6) returning id, name, phone, email, address, notes, archived_at, created_at`,
      [context.businessId, cleaned.name, cleaned.phone, cleaned.email, cleaned.address, cleaned.notes],
    );
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "supplier.create",
      entity: "supplier",
      entityId: rows[0]!.id,
      after: { name: cleaned.name },
    });
    return toSupplier(rows[0]!);
  });
}

export async function updateSupplier(
  db: Db,
  context: PermissionContext,
  id: string,
  patch: Partial<SupplierInput>,
): Promise<Supplier> {
  return withTenant(db, context, async (tx) => {
    const existing = await tx.query<Row>(`${SELECT} where id = $1`, [id]);
    if (!existing[0]) throw new NotFoundError("Supplier not found");
    const before = toSupplier(existing[0]);
    const cleaned = clean({
      name: patch.name ?? before.name,
      phone: patch.phone ?? before.phone,
      email: patch.email ?? before.email,
      address: patch.address ?? before.address,
      notes: patch.notes ?? before.notes,
    });
    const rows = await tx.query<Row>(
      `update suppliers set name = $2, phone = $3, email = $4, address = $5, notes = $6
        where id = $1 returning id, name, phone, email, address, notes, archived_at, created_at`,
      [id, cleaned.name, cleaned.phone, cleaned.email, cleaned.address, cleaned.notes],
    );
    const after = toSupplier(rows[0]!);
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "supplier.update",
      entity: "supplier",
      entityId: id,
      before,
      after,
    });
    return after;
  });
}

export async function setSupplierArchived(
  db: Db,
  context: PermissionContext,
  id: string,
  archived: boolean,
): Promise<Supplier> {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<Row>(
      `update suppliers set archived_at = ${archived ? "now()" : "null"} where id = $1
       returning id, name, phone, email, address, notes, archived_at, created_at`,
      [id],
    );
    if (!rows[0]) throw new NotFoundError("Supplier not found");
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: archived ? "supplier.archive" : "supplier.restore",
      entity: "supplier",
      entityId: id,
      after: { archivedAt: toSupplier(rows[0]).archivedAt },
    });
    return toSupplier(rows[0]);
  });
}
