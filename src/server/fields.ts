/**
 * Owner-defined custom fields.
 *
 * A field definition belongs to one business and one entity. Values live in the
 * row's `custom_fields` JSON bag keyed by the field's stable key, and are
 * validated against the definition on every write: a number field never stores
 * "twelve", a date field never stores "next Friday", and an unknown key is
 * refused rather than silently dropped.
 */

import { ValidationError } from "./errors";
import { withTenant, type Db, type Tx } from "./db";
import type { PermissionContext } from "./rbac";

export type FieldKind = "text" | "number" | "date" | "select" | "checkbox";
export type FieldDefinition = {
  id: string;
  entity: "customer" | "product" | "invoice";
  key: string;
  label: string;
  kind: FieldKind;
  options: string[];
};

export async function readFieldDefinitions(tx: Tx, entity: FieldDefinition["entity"]): Promise<FieldDefinition[]> {
  const rows = await tx.query<{
    id: string;
    entity: FieldDefinition["entity"];
    key: string;
    label: string;
    kind: FieldKind;
    options: string[] | null;
  }>(
    `select id, entity, key, label, kind, options
       from business_custom_fields
      where entity = $1
      order by created_at asc, label asc`,
    [entity],
  );
  return rows.map((row) => ({ ...row, options: row.options ?? [] }));
}

/** Validate a JSON bag against the definitions; unknown keys are refused. */
export function validateCustomFields(
  definitions: readonly FieldDefinition[],
  values: unknown,
): Record<string, string | number | boolean> {
  if (values === undefined || values === null) return {};
  if (typeof values !== "object" || Array.isArray(values)) {
    throw new ValidationError("Custom fields must be an object");
  }
  const known = new Map(definitions.map((definition) => [definition.key, definition]));
  const result: Record<string, string | number | boolean> = {};

  for (const [key, raw] of Object.entries(values as Record<string, unknown>)) {
    const definition = known.get(key);
    if (!definition) throw new ValidationError(`No custom field "${key}"`);
    if (raw === null || raw === "" || raw === undefined) continue;

    if (definition.kind === "number") {
      const number = Number(raw);
      if (!Number.isFinite(number)) throw new ValidationError(`${definition.label} must be a number`);
      result[key] = number;
    } else if (definition.kind === "checkbox") {
      if (raw !== true && raw !== false && raw !== "true" && raw !== "false") {
        throw new ValidationError(`${definition.label} must be yes or no`);
      }
      result[key] = raw === true || raw === "true";
    } else if (definition.kind === "date") {
      const text = String(raw);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(new Date(`${text}T00:00:00Z`).getTime())) {
        throw new ValidationError(`${definition.label} must be a date (YYYY-MM-DD)`);
      }
      result[key] = text;
    } else if (definition.kind === "select") {
      const text = String(raw);
      if (!definition.options.includes(text)) {
        throw new ValidationError(`${definition.label} must be one of: ${definition.options.join(", ")}`);
      }
      result[key] = text;
    } else {
      const text = String(raw);
      if (text.length > 500) throw new ValidationError(`${definition.label} is too long`);
      result[key] = text;
    }
  }
  return result;
}

export async function listFields(db: Db, context: PermissionContext) {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{
      id: string;
      entity: FieldDefinition["entity"];
      key: string;
      label: string;
      kind: FieldKind;
      options: string[] | null;
      created_at: Date | string;
    }>(
      `select id, entity, key, label, kind, options, created_at
         from business_custom_fields order by entity asc, label asc`,
    );
    return rows.map((row) => ({ ...row, options: row.options ?? [] }));
  });
}

export async function createField(
  db: Db,
  context: PermissionContext,
  input: { entity: string; label: string; kind: string; options?: unknown },
): Promise<FieldDefinition> {
  const entity = input.entity.trim();
  if (!["customer", "product", "invoice"].includes(entity)) throw new ValidationError("Unknown entity");
  const label = input.label.trim();
  if (label.length < 1 || label.length > 60) throw new ValidationError("Label must be 1–60 characters");
  const kind = input.kind.trim();
  if (!["text", "number", "date", "select", "checkbox"].includes(kind)) throw new ValidationError("Unknown field type");

  const options = Array.isArray(input.options) ? input.options.map((value) => String(value).trim()).filter(Boolean) : [];
  if (kind === "select" && (options.length < 1 || options.length > 40)) {
    throw new ValidationError("A dropdown needs between 1 and 40 options");
  }

  const key = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  if (!key) throw new ValidationError("Label must contain a letter or a number");

  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<FieldDefinition>(
      `insert into business_custom_fields (business_id, entity, key, label, kind, options)
       values ($1, $2, $3, $4, $5, $6::jsonb)
       on conflict (business_id, entity, key) do update
         set label = excluded.label, kind = excluded.kind, options = excluded.options
       returning id, entity, key, label, kind, options`,
      [context.businessId, entity, key, label, kind, JSON.stringify(kind === "select" ? options : [])],
    );
    return { ...rows[0]!, options: (rows[0]!.options as unknown as string[]) ?? [] };
  });
}
