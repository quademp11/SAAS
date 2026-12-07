/**
 * Customer and product import from CSV or Excel.
 *
 * The file is parsed server-side, columns are mapped by header, and every row is
 * validated before anything is written. A commit is one transaction with an
 * `imports` row; undo archives exactly the rows that import created, so a
 * spreadsheet mistake never touches rows someone typed by hand.
 *
 * 5,000 rows are inserted in batches inside that one transaction rather than one
 * statement per row, which keeps a large file responsive without giving up
 * all-or-nothing behaviour.
 */

import { recordAudit } from "./audit";
import { withTenant, type Db, type Tx } from "./db";
import { NotFoundError, ValidationError } from "./errors";
import { readFieldDefinitions, validateCustomFields, type FieldDefinition } from "./fields";
import { newId } from "./auth/tokens";
import { normalizeTags } from "./catalog";
import type { PermissionContext } from "./rbac";

export type ImportEntity = "customers" | "products";

export const IMPORT_TARGETS: Record<ImportEntity, readonly string[]> = {
  customers: [
    "name",
    "phone",
    "email",
    "address",
    "taxNumber",
    "notes",
    "creditLimit",
    "paymentTermsDays",
    "tags",
  ],
  products: ["name", "sku", "barcode", "category", "unit", "price", "cost", "taxRate", "trackStock", "tags"],
};

export const REQUIRED_TARGETS: Record<ImportEntity, readonly string[]> = {
  customers: ["name"],
  products: ["name"],
};

export type ParsedSheet = { headers: string[]; rows: string[][] };

const MAX_ROWS = 20_000;

/* ------------------------------------------------------------------ parsing */

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export async function parseSpreadsheet(fileName: string, bytes: Uint8Array): Promise<ParsedSheet> {
  if (bytes.byteLength === 0) throw new ValidationError("The file is empty");
  if (bytes.byteLength > 8 * 1024 * 1024) throw new ValidationError("Files are limited to 8 MB");

  let table: string[][];
  if (fileName.toLowerCase().endsWith(".xlsx") || fileName.toLowerCase().endsWith(".xls")) {
    const XLSX = await import("xlsx");
    const book = XLSX.read(bytes, { type: "buffer" });
    const sheetName = book.SheetNames[0];
    if (!sheetName) throw new ValidationError("The workbook has no sheets");
    const sheet = book.Sheets[sheetName]!;
    const json = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: "" });
    table = json.map((row) => (Array.isArray(row) ? row.map((cell) => String(cell ?? "").trim()) : []));
  } else {
    const text = new TextDecoder("utf-8").decode(bytes).replace(/^\ufeff/, "");
    table = parseCsv(text).map((row) => row.map((cell) => cell.trim()));
  }

  const cleaned = table.filter((row) => row.some((cell) => cell !== ""));
  const headerRow = cleaned[0];
  if (!headerRow || headerRow.length === 0) throw new ValidationError("The file has no header row");
  const headers = headerRow.map((header) => header.trim());
  const rows = cleaned.slice(1);
  if (rows.length === 0) throw new ValidationError("The file has no data rows");
  if (rows.length > MAX_ROWS) throw new ValidationError(`Files are limited to ${MAX_ROWS} rows`);
  return { headers, rows };
}

/** Best-effort mapping from the file's headers to the target fields. */
export function suggestMapping(entity: ImportEntity, headers: readonly string[]): Record<string, string> {
  const mapping: Record<string, string> = {};
  for (const target of IMPORT_TARGETS[entity]) {
    const lower = target.toLowerCase();
    const found = headers.find((header) => {
      const normalised = header.toLowerCase().replace(/[^a-z0-9]/g, "");
      return normalised === lower || normalised === lower.replace(/[^a-z0-9]/g, "");
    });
    if (found) mapping[target] = found;
  }
  return mapping;
}

/* --------------------------------------------------------------- validation */

export type RowError = { row: number; field: string; message: string };

function mappingProblem(entity: ImportEntity, headers: readonly string[], mapping: Record<string, unknown>): void {
  for (const target of REQUIRED_TARGETS[entity]) {
    if (typeof mapping[target] !== "string" || !headers.includes(mapping[target] as string)) {
      throw new ValidationError(`Map a column to "${target}"`);
    }
  }
  for (const [target, header] of Object.entries(mapping)) {
    if (!IMPORT_TARGETS[entity].includes(target) && !target.startsWith("field:")) {
      throw new ValidationError(`Unknown target "${target}"`);
    }
    if (typeof header !== "string" || (header !== "" && !headers.includes(header))) {
      throw new ValidationError(`Column "${String(header)}" is not in the file`);
    }
  }
}

type Lookups = {
  categories: Map<string, string>;
  units: Set<string>;
  rates: Map<string, string>;
  productFields: readonly FieldDefinition[];
  customerFields: readonly FieldDefinition[];
  existingSkus: Set<string>;
};

async function readLookups(tx: Tx): Promise<Lookups> {
  const categories = await tx.query<{ id: string; name: string }>(`select id, name from business_categories`);
  const units = await tx.query<{ name: string }>(`select name from business_units`);
  const rates = await tx.query<{ id: string; name: string }>(`select id, name from business_tax_rates`);
  const skus = await tx.query<{ sku: string }>(`select sku from products where sku <> ''`);
  return {
    categories: new Map(categories.map((row) => [row.name.toLowerCase(), row.id])),
    units: new Set(units.map((row) => row.name.toLowerCase())),
    rates: new Map(rates.map((row) => [row.name.toLowerCase(), row.id])),
    productFields: await readFieldDefinitions(tx, "product"),
    customerFields: await readFieldDefinitions(tx, "customer"),
    existingSkus: new Set(skus.map((row) => row.sku.toLowerCase())),
  };
}

type PreparedRow =
  | {
      entity: "customers";
      name: string;
      phone: string;
      email: string;
      address: string;
      taxNumber: string;
      notes: string;
      creditLimitMinor: number;
      paymentTermsDays: number;
      tags: string[];
      customFields: Record<string, string | number | boolean>;
    }
  | {
      entity: "products";
      name: string;
      sku: string;
      barcode: string;
      categoryId: string | null;
      unit: string;
      priceMinor: number;
      costMinor: number;
      taxRateId: string | null;
      trackStock: boolean;
      tags: string[];
      customFields: Record<string, string | number | boolean>;
    };

function moneyToMinor(value: string, field: string, errors: RowError[], row: number): number {
  if (value === "") return 0;
  const number = Number(value.replace(/[,\s]/g, ""));
  if (!Number.isFinite(number) || number < 0) {
    errors.push({ row, field, message: `${field} must be a positive number` });
    return 0;
  }
  return Math.round(number * 100);
}

function prepareRow(
  entity: ImportEntity,
  raw: Record<string, string>,
  rowNumber: number,
  lookups: Lookups,
  seenSkus: Set<string>,
): { prepared?: PreparedRow; errors: RowError[] } {
  const errors: RowError[] = [];
  const name = (raw.name ?? "").trim();
  if (!name) errors.push({ row: rowNumber, field: "name", message: "Name is required" });
  if (name.length > 120) errors.push({ row: rowNumber, field: "name", message: "Name is at most 120 characters" });
  const tags = (raw.tags ?? "")
    .split(/[,;]/)
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 20);

  if (entity === "customers") {
    const email = (raw.email ?? "").trim();
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      errors.push({ row: rowNumber, field: "email", message: "Email is not a valid address" });
    }
    const termsRaw = (raw.paymentTermsDays ?? "").trim();
    const terms = termsRaw === "" ? 0 : Number(termsRaw);
    if (!Number.isInteger(terms) || terms < 0 || terms > 365) {
      errors.push({ row: rowNumber, field: "paymentTermsDays", message: "Payment terms must be 0–365 days" });
    }
    let customFields: Record<string, string | number | boolean> = {};
    try {
      customFields = validateCustomFields(lookups.customerFields, pickCustom(raw, lookups.customerFields));
    } catch (error) {
      errors.push({ row: rowNumber, field: "custom", message: error instanceof Error ? error.message : "Invalid custom field" });
    }
    const creditLimitMinor = moneyToMinor((raw.creditLimit ?? "").trim(), "creditLimit", errors, rowNumber);
    if (errors.length > 0) return { errors };
    return {
      errors,
      prepared: {
        entity: "customers",
        name,
        phone: (raw.phone ?? "").trim(),
        email,
        address: (raw.address ?? "").trim(),
        taxNumber: (raw.taxNumber ?? "").trim(),
        notes: (raw.notes ?? "").trim(),
        creditLimitMinor,
        paymentTermsDays: terms,
        tags,
        customFields,
      },
    };
  }

  const sku = (raw.sku ?? "").trim();
  if (sku.length > 40) errors.push({ row: rowNumber, field: "sku", message: "SKU is at most 40 characters" });
  if (sku && seenSkus.has(sku.toLowerCase())) {
    errors.push({ row: rowNumber, field: "sku", message: "SKU is repeated in this file" });
  }
  seenSkus.add(sku.toLowerCase());
  if (sku && lookups.existingSkus.has(sku.toLowerCase())) {
    errors.push({ row: rowNumber, field: "sku", message: "SKU already exists" });
  }

  const categoryName = (raw.category ?? "").trim();
  const categoryId = categoryName ? lookups.categories.get(categoryName.toLowerCase()) : null;
  if (categoryName && !categoryId) {
    errors.push({ row: rowNumber, field: "category", message: `Unknown category "${categoryName}"` });
  }
  const unit = (raw.unit ?? "").trim();
  if (unit && !lookups.units.has(unit.toLowerCase())) {
    errors.push({ row: rowNumber, field: "unit", message: `Unknown unit "${unit}"` });
  }
  const taxName = (raw.taxRate ?? "").trim();
  const taxRateId = taxName ? lookups.rates.get(taxName.toLowerCase()) : null;
  if (taxName && !taxRateId) {
    errors.push({ row: rowNumber, field: "taxRate", message: `Unknown tax rate "${taxName}"` });
  }
  const stockRaw = (raw.trackStock ?? "").trim().toLowerCase();
  if (stockRaw && !["yes", "no", "true", "false", "1", "0"].includes(stockRaw)) {
    errors.push({ row: rowNumber, field: "trackStock", message: "Track stock must be yes or no" });
  }

  let customFields: Record<string, string | number | boolean> = {};
  try {
    customFields = validateCustomFields(lookups.productFields, pickCustom(raw, lookups.productFields));
  } catch (error) {
    errors.push({ row: rowNumber, field: "custom", message: error instanceof Error ? error.message : "Invalid custom field" });
  }

  const priceMinor = moneyToMinor((raw.price ?? "").trim(), "price", errors, rowNumber);
  const costMinor = moneyToMinor((raw.cost ?? "").trim(), "cost", errors, rowNumber);
  if (errors.length > 0) return { errors };
  return {
    errors,
    prepared: {
      entity: "products",
      name,
      sku,
      barcode: (raw.barcode ?? "").trim().slice(0, 60),
      categoryId: categoryId ?? null,
      unit,
      priceMinor,
      costMinor,
      taxRateId: taxRateId ?? null,
      trackStock: ["yes", "true", "1"].includes(stockRaw),
      tags,
      customFields,
    },
  };
}

/** Bracket a custom field header as `field:batchNumber` in the source file. */
function pickCustom(raw: Record<string, string>, definitions: readonly FieldDefinition[]) {
  const picked: Record<string, string> = {};
  for (const definition of definitions) {
    const value = raw[`field:${definition.key}`];
    if (value !== undefined && value !== "") picked[definition.key] = value;
  }
  return picked;
}

export type ImportReport = {
  entity: ImportEntity;
  headers: string[];
  suggested: Record<string, string>;
  mapping: Record<string, string>;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  errors: RowError[];
  preview: { row: number; values: Record<string, string> }[];
};

export async function analyzeImport(
  db: Db,
  context: PermissionContext,
  input: { entity: ImportEntity; sheet: ParsedSheet; mapping: Record<string, unknown> },
): Promise<{ report: ImportReport; prepared: PreparedRow[] }> {
  mappingProblem(input.entity, input.sheet.headers, input.mapping);
  const mapping = Object.fromEntries(
    Object.entries(input.mapping).filter(([, header]) => typeof header === "string" && header !== ""),
  ) as Record<string, string>;

  return withTenant(db, context, async (tx) => {
    const lookups = await readLookups(tx);
    const definitions = input.entity === "customers" ? lookups.customerFields : lookups.productFields;
    for (const target of Object.keys(input.mapping)) {
      if (target.startsWith("field:") && !definitions.some((field) => field.key === target.slice(6))) {
        throw new ValidationError(`No custom field "${target.slice(6)}" for ${input.entity}`);
      }
    }
    const prepared: PreparedRow[] = [];
    const errors: RowError[] = [];
    const seenSkus = new Set<string>();

    input.sheet.rows.forEach((cells, index) => {
      const rowNumber = index + 2; // header is row 1
      const raw: Record<string, string> = {};
      for (const [target, header] of Object.entries(mapping)) {
        raw[target] = cells[input.sheet.headers.indexOf(header)] ?? "";
      }
      // Custom fields are mapped as `field:<key>` targets.
      for (const header of input.sheet.headers) {
        const match = /^field:(.+)$/.exec(header);
        if (match) raw[`field:${match[1]}`] = cells[input.sheet.headers.indexOf(header)] ?? "";
      }
      const result = prepareRow(input.entity, raw, rowNumber, lookups, seenSkus);
      errors.push(...result.errors);
      if (result.prepared) prepared.push(result.prepared);
    });

    return {
      report: {
        entity: input.entity,
        headers: input.sheet.headers,
        suggested: suggestMapping(input.entity, input.sheet.headers),
        mapping,
        totalRows: input.sheet.rows.length,
        validRows: prepared.length,
        invalidRows: input.sheet.rows.length - prepared.length,
        errors: errors.slice(0, 500),
        preview: input.sheet.rows.slice(0, 10).map((cells, index) => ({
          row: index + 2,
          values: Object.fromEntries(input.sheet.headers.map((header, position) => [header, cells[position] ?? ""])),
        })),
      },
      prepared,
    };
  });
}

/* ------------------------------------------------------------------- commit */

export async function commitImport(
  db: Db,
  context: PermissionContext,
  input: {
    entity: ImportEntity;
    fileName: string;
    sheet: ParsedSheet;
    mapping: Record<string, unknown>;
  },
): Promise<{ importId: string; createdRows: number }> {
  const { report, prepared } = await analyzeImport(db, context, input);
  if (report.invalidRows > 0) {
    throw new ValidationError(
      `${report.invalidRows} row${report.invalidRows === 1 ? "" : "s"} need fixing before this import can be committed`,
    );
  }
  if (prepared.length === 0) throw new ValidationError("There is nothing to import");

  const importId = newId();
  return withTenant(db, context, async (tx) => {
    await tx.query(
      `insert into imports (id, business_id, entity, file_name, mapping, total_rows, created_rows, created_by_user_id)
       values ($1, $2, $3, $4, $5::jsonb, $6, 0, $7)`,
      [
        importId,
        context.businessId,
        input.entity,
        input.fileName.slice(0, 200),
        JSON.stringify(report.mapping),
        prepared.length,
        context.userId,
      ],
    );

    const uniqueTags = [...new Set(prepared.flatMap((row) => row.tags))];
    await normalizeTags(tx, context.businessId, uniqueTags);

    let created = 0;
    if (input.entity === "customers") {
      const rows = prepared as Extract<PreparedRow, { entity: "customers" }>[];
      for (let offset = 0; offset < rows.length; offset += 200) {
        const batch = rows.slice(offset, offset + 200);
        const values: unknown[] = [];
        const tuples = batch.map((row) => {
          const base = values.length;
          values.push(
            context.businessId,
            row.name,
            row.phone,
            row.email,
            row.address,
            row.taxNumber,
            row.notes,
            row.creditLimitMinor,
            row.paymentTermsDays,
            row.tags,
            JSON.stringify(row.customFields),
            importId,
          );
          return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}::jsonb, $${base + 12})`;
        });
        const inserted = await tx.query<{ id: string }>(
          `insert into customers
             (business_id, name, phone, email, address, tax_number, notes, credit_limit_minor,
              payment_terms_days, tags, custom_fields, import_id)
           values ${tuples.join(", ")} returning id`,
          values,
        );
        created += inserted.length;
      }
    } else {
      const rows = prepared as Extract<PreparedRow, { entity: "products" }>[];
      for (let offset = 0; offset < rows.length; offset += 200) {
        const batch = rows.slice(offset, offset + 200);
        const values: unknown[] = [];
        const tuples = batch.map((row) => {
          const base = values.length;
          values.push(
            context.businessId,
            row.name,
            row.sku,
            row.barcode,
            row.categoryId,
            row.unit,
            row.priceMinor,
            row.costMinor,
            row.taxRateId,
            row.trackStock,
            row.tags,
            JSON.stringify(row.customFields),
            importId,
          );
          return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}, $${base + 12}::jsonb, $${base + 13})`;
        });
        const inserted = await tx.query<{ id: string }>(
          `insert into products
             (business_id, name, sku, barcode, category_id, unit, price_minor, cost_minor, tax_rate_id,
              track_stock, tags, custom_fields, import_id)
           values ${tuples.join(", ")} returning id`,
          values,
        );
        created += inserted.length;
      }
    }

    await tx.query(`update imports set created_rows = $2 where id = $1`, [importId, created]);
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "import.commit",
      entity: "import",
      entityId: importId,
      after: { entity: input.entity, fileName: input.fileName, createdRows: created },
    });
    return { importId, createdRows: created };
  });
}

/** Soft rollback: archive exactly the rows this import created. */
export async function undoImport(
  db: Db,
  context: PermissionContext,
  importId: string,
): Promise<{ archived: number }> {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ id: string; entity: ImportEntity; status: string }>(
      `select id, entity, status from imports where id = $1`,
      [importId],
    );
    const record = rows[0];
    if (!record) throw new NotFoundError("Import not found");
    if (record.status === "undone") throw new ValidationError("This import was already undone");

    const archived =
      record.entity === "customers"
        ? await tx.query<{ id: string }>(
            `update customers set archived_at = now() where import_id = $1 and archived_at is null returning id`,
            [importId],
          )
        : await tx.query<{ id: string }>(
            `update products set archived_at = now(), active = false
              where import_id = $1 and archived_at is null returning id`,
            [importId],
          );

    await tx.query(`update imports set status = 'undone', undone_at = now(), undone_by_user_id = $2 where id = $1`, [
      importId,
      context.userId,
    ]);
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "import.undo",
      entity: "import",
      entityId: importId,
      after: { archived: archived.length },
    });
    return { archived: archived.length };
  });
}
