/**
 * Customers: list, create, edit, archive and duplicate detection.
 *
 * A customer is never deleted: invoices reference them and deleting would rewrite
 * financial history. Archiving hides the row from the active list and keeps every
 * document readable. Writes validate custom fields against the owner's
 * definitions and keep the tag catalogue in step with the row.
 */

import { recordAudit } from "./audit";
import { normalizeTags } from "./catalog";
import { withTenant, type Db, type Tx } from "./db";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { readFieldDefinitions, validateCustomFields, type FieldDefinition } from "./fields";
import { likePattern, offsetFor, type ListParams } from "./list-query";
import type { PermissionContext } from "./rbac";

export type CustomerInput = {
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  taxNumber?: string;
  notes?: string;
  creditLimitMinor?: number;
  paymentTermsDays?: number;
  tags?: string[];
  customFields?: Record<string, unknown>;
};

export type Customer = {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  taxNumber: string;
  notes: string;
  creditLimitMinor: number;
  paymentTermsDays: number;
  tags: string[];
  customFields: Record<string, unknown>;
  archivedAt: string | null;
  createdAt: string;
};

const SORTS = {
  name: "lower(name)",
  created_at: "created_at",
  credit_limit_minor: "credit_limit_minor",
} as const;

export const CUSTOMER_SORTS = Object.keys(SORTS) as (keyof typeof SORTS)[];

type CustomerRow = {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  tax_number: string;
  notes: string;
  credit_limit_minor: string | number;
  payment_terms_days: string | number;
  tags: string[] | null;
  custom_fields: Record<string, unknown> | null;
  archived_at: Date | string | null;
  created_at: Date | string;
};

function toCustomer(row: CustomerRow): Customer {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    address: row.address,
    taxNumber: row.tax_number,
    notes: row.notes,
    creditLimitMinor: Number(row.credit_limit_minor),
    paymentTermsDays: Number(row.payment_terms_days),
    tags: row.tags ?? [],
    customFields: row.custom_fields ?? {},
    archivedAt: row.archived_at ? new Date(row.archived_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

function shortText(value: unknown, label: string, max: number): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new ValidationError(`${label} must be text`);
  const text = value.trim();
  if (text.length > max) throw new ValidationError(`${label} is at most ${max} characters`);
  return text;
}

function cleanEmail(value: unknown): string {
  const email = shortText(value, "Email", 160);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ValidationError("Email is not a valid address");
  return email;
}

function wholeNumber(value: unknown, label: string, min: number, max: number): number {
  if (value === undefined || value === null || value === "") return 0;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new ValidationError(`${label} must be a whole number between ${min} and ${max}`);
  }
  return number;
}

async function cleanInput(
  tx: Tx,
  input: CustomerInput,
  definitions: readonly FieldDefinition[],
): Promise<{
  name: string;
  phone: string;
  email: string;
  address: string;
  taxNumber: string;
  notes: string;
  creditLimitMinor: number;
  paymentTermsDays: number;
  customFields: Record<string, string | number | boolean>;
}> {
  const name = shortText(input.name, "Name", 120);
  if (!name) throw new ValidationError("A customer needs a name");
  return {
    name,
    phone: shortText(input.phone, "Phone", 40),
    email: cleanEmail(input.email),
    address: shortText(input.address, "Address", 400),
    taxNumber: shortText(input.taxNumber, "Tax number", 40),
    notes: shortText(input.notes, "Notes", 2000),
    creditLimitMinor: wholeNumber(input.creditLimitMinor, "Credit limit", 0, 1_000_000_000_00),
    paymentTermsDays: wholeNumber(input.paymentTermsDays, "Payment terms", 0, 365),
    customFields: validateCustomFields(definitions, input.customFields),
  };
}

async function readCustomerRow(tx: Tx, id: string): Promise<CustomerRow> {
  const rows = await tx.query<CustomerRow>(
    `select id, name, phone, email, address, tax_number, notes, credit_limit_minor,
            payment_terms_days, tags, custom_fields, archived_at, created_at
       from customers where id = $1`,
    [id],
  );
  if (!rows[0]) throw new NotFoundError("Customer not found");
  return rows[0];
}

export async function listCustomers(
  db: Db,
  context: PermissionContext,
  params: ListParams,
): Promise<{ rows: Customer[]; total: number; page: number; pageSize: number }> {
  return withTenant(db, context, async (tx) => {
    const where: string[] = ["business_id = $1"];
    const values: unknown[] = [context.businessId];
    if (params.archived === "active") where.push("archived_at is null");
    if (params.archived === "archived") where.push("archived_at is not null");
    if (params.q) {
      values.push(likePattern(params.q));
      where.push(
        `(name ilike $${values.length} or phone ilike $${values.length} or email ilike $${values.length} or tax_number ilike $${values.length})`,
      );
    }
    if (params.tag) {
      values.push(params.tag);
      where.push(`$${values.length} = any(tags)`);
    }
    const filter = where.join(" and ");

    const count = await tx.query<{ total: string }>(`select count(*)::text as total from customers where ${filter}`, values);
    const rows = await tx.query<CustomerRow>(
      `select id, name, phone, email, address, tax_number, notes, credit_limit_minor,
              payment_terms_days, tags, custom_fields, archived_at, created_at
         from customers
        where ${filter}
        order by ${SORTS[params.sort as keyof typeof SORTS] ?? SORTS.name} ${params.dir}, id
        limit ${params.pageSize} offset ${offsetFor(params)}`,
      values,
    );
    return {
      rows: rows.map(toCustomer),
      total: Number(count[0]?.total ?? 0),
      page: params.page,
      pageSize: params.pageSize,
    };
  });
}

/** Every matching row, for an export. Capped so one request cannot stream forever. */
export async function allCustomers(
  db: Db,
  context: PermissionContext,
  params: ListParams,
): Promise<Customer[]> {
  const result = await listCustomers(db, context, { ...params, page: 1, pageSize: 200 });
  if (result.total <= 200) return result.rows;
  const rows = [...result.rows];
  const pages = Math.ceil(result.total / 200);
  for (let page = 2; page <= Math.min(pages, 100); page += 1) {
    const next = await listCustomers(db, context, { ...params, page, pageSize: 200 });
    rows.push(...next.rows);
  }
  return rows;
}

export async function getCustomer(db: Db, context: PermissionContext, id: string): Promise<Customer> {
  return withTenant(db, context, async (tx) => toCustomer(await readCustomerRow(tx, id)));
}

export async function createCustomer(
  db: Db,
  context: PermissionContext,
  input: CustomerInput,
): Promise<Customer> {
  return withTenant(db, context, async (tx) => {
    const definitions = await readFieldDefinitions(tx, "customer");
    const tags = input.tags ? await normalizeTags(tx, context.businessId, input.tags) : [];
    const cleaned = await cleanInput(tx, input, definitions);
    const rows = await tx.query<CustomerRow>(
      `insert into customers
         (business_id, name, phone, email, address, tax_number, notes, credit_limit_minor,
          payment_terms_days, tags, custom_fields)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
       returning id, name, phone, email, address, tax_number, notes, credit_limit_minor,
                 payment_terms_days, tags, custom_fields, archived_at, created_at`,
      [
        context.businessId,
        cleaned.name,
        cleaned.phone,
        cleaned.email,
        cleaned.address,
        cleaned.taxNumber,
        cleaned.notes,
        cleaned.creditLimitMinor,
        cleaned.paymentTermsDays,
        tags,
        JSON.stringify(cleaned.customFields),
      ],
    );
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "customer.create",
      entity: "customer",
      entityId: rows[0]!.id,
      after: { name: cleaned.name, phone: cleaned.phone, email: cleaned.email },
    });
    return toCustomer(rows[0]!);
  });
}

export async function updateCustomer(
  db: Db,
  context: PermissionContext,
  id: string,
  patch: Partial<CustomerInput>,
): Promise<Customer> {
  return withTenant(db, context, async (tx) => {
    const before = toCustomer(await readCustomerRow(tx, id));
    const definitions = await readFieldDefinitions(tx, "customer");
    const merged: CustomerInput = {
      name: patch.name ?? before.name,
      phone: patch.phone ?? before.phone,
      email: patch.email ?? before.email,
      address: patch.address ?? before.address,
      taxNumber: patch.taxNumber ?? before.taxNumber,
      notes: patch.notes ?? before.notes,
      creditLimitMinor: patch.creditLimitMinor ?? before.creditLimitMinor,
      paymentTermsDays: patch.paymentTermsDays ?? before.paymentTermsDays,
      tags: patch.tags ?? before.tags,
      customFields: patch.customFields ?? before.customFields,
    };
    const tags = await normalizeTags(tx, context.businessId, merged.tags);
    const cleaned = await cleanInput(tx, merged, definitions);
    const rows = await tx.query<CustomerRow>(
      `update customers
          set name = $2, phone = $3, email = $4, address = $5, tax_number = $6, notes = $7,
              credit_limit_minor = $8, payment_terms_days = $9, tags = $10, custom_fields = $11::jsonb
        where id = $1
        returning id, name, phone, email, address, tax_number, notes, credit_limit_minor,
                  payment_terms_days, tags, custom_fields, archived_at, created_at`,
      [
        id,
        cleaned.name,
        cleaned.phone,
        cleaned.email,
        cleaned.address,
        cleaned.taxNumber,
        cleaned.notes,
        cleaned.creditLimitMinor,
        cleaned.paymentTermsDays,
        tags,
        JSON.stringify(cleaned.customFields),
      ],
    );
    const after = toCustomer(rows[0]!);
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "customer.update",
      entity: "customer",
      entityId: id,
      before,
      after,
    });
    return after;
  });
}

export async function setCustomerArchived(
  db: Db,
  context: PermissionContext,
  id: string,
  archived: boolean,
): Promise<Customer> {
  return withTenant(db, context, async (tx) => {
    const before = toCustomer(await readCustomerRow(tx, id));
    const rows = await tx.query<CustomerRow>(
      `update customers set archived_at = ${archived ? "now()" : "null"} where id = $1
       returning id, name, phone, email, address, tax_number, notes, credit_limit_minor,
                 payment_terms_days, tags, custom_fields, archived_at, created_at`,
      [id],
    );
    const after = toCustomer(rows[0]!);
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: archived ? "customer.archive" : "customer.restore",
      entity: "customer",
      entityId: id,
      before: { archivedAt: before.archivedAt },
      after: { archivedAt: after.archivedAt },
    });
    return after;
  });
}

export async function bulkCustomers(
  db: Db,
  context: PermissionContext,
  input: { ids: unknown; action: string },
): Promise<{ changed: number }> {
  if (!Array.isArray(input.ids) || input.ids.length === 0) throw new ValidationError("Choose at least one customer");
  if (input.ids.length > 200) throw new ValidationError("At most 200 rows at a time");
  const ids = input.ids.map((id) => String(id));
  if (!["archive", "restore"].includes(input.action)) throw new ValidationError("Unknown bulk action");

  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ id: string }>(
      `update customers
          set archived_at = ${input.action === "archive" ? "now()" : "null"}
        where id = any($1::uuid[])
        returning id`,
      [ids],
    );
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: `customer.bulk_${input.action}`,
      entity: "customer",
      after: { ids: rows.map((row) => row.id) },
    });
    return { changed: rows.length };
  });
}

/**
 * The same phone or email already on another row. The quick-add form calls this
 * before saving so a duplicate is a choice, not an accident.
 */
export async function findCustomerDuplicates(
  db: Db,
  context: PermissionContext,
  input: { phone?: string; email?: string; excludeId?: string },
): Promise<Customer[]> {
  const phone = (input.phone ?? "").trim();
  const email = (input.email ?? "").trim();
  if (!phone && !email) return [];
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<CustomerRow>(
      `select id, name, phone, email, address, tax_number, notes, credit_limit_minor,
              payment_terms_days, tags, custom_fields, archived_at, created_at
         from customers
        where business_id = $1
          and id <> $4::uuid
          and (
            (
              $2 <> ''
              and case
                when length(regexp_replace($2, '[^0-9]', '', 'g')) >= 5
                  then regexp_replace(phone, '[^0-9]', '', 'g') = regexp_replace($2, '[^0-9]', '', 'g')
                else phone = $2
              end
            )
            or ($3 <> '' and lower(email) = lower($3))
          )
        order by created_at asc
        limit 5`,
      [context.businessId, phone, email, input.excludeId ?? "00000000-0000-0000-0000-000000000000"],
    );
    return rows.map(toCustomer);
  });
}

/** Row insert reused by the importer: same validation, inside the caller's transaction. */
export async function insertImportedCustomer(
  tx: Tx,
  businessId: string,
  userId: string,
  input: CustomerInput,
  importId: string,
): Promise<string> {
  const definitions = await readFieldDefinitions(tx, "customer");
  const cleaned = await cleanInput(tx, input, definitions);
  const tags = input.tags ? await normalizeTags(tx, businessId, input.tags) : [];
  const rows = await tx.query<{ id: string }>(
    `insert into customers
       (business_id, name, phone, email, address, tax_number, notes, credit_limit_minor,
        payment_terms_days, tags, custom_fields, import_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12)
     returning id`,
    [
      businessId,
      cleaned.name,
      cleaned.phone,
      cleaned.email,
      cleaned.address,
      cleaned.taxNumber,
      cleaned.notes,
      cleaned.creditLimitMinor,
      cleaned.paymentTermsDays,
      tags,
      JSON.stringify(cleaned.customFields),
      importId,
    ],
  );
  return rows[0]!.id;
}

export async function assertUniqueCustomerEmail(
  tx: Tx,
  email: string,
  excludeId?: string,
): Promise<void> {
  if (!email) return;
  const rows = await tx.query<{ id: string }>(
    `select id from customers where lower(email) = lower($1) and id <> $2::uuid limit 1`,
    [email, excludeId ?? "00000000-0000-0000-0000-000000000000"],
  );
  if (rows[0]) throw new ConflictError("Another customer already uses that email");
}
