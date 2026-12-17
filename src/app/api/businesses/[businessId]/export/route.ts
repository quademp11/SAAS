import { allCustomers, CUSTOMER_SORTS } from "@/server/customers";
import { localDateIn } from "@/domain/report-period";
import { reportBusiness } from "@/server/report-business";
import { withTenant } from "@/server/db";
import { database } from "@/server/database";
import { ValidationError } from "@/server/errors";
import { errorResponse, requireBusiness, streamBytes } from "@/server/http";
import { parseListParams, safeFileName, toCsv, toXlsx, type ExportColumn, type ExportRow } from "@/server/list-query";

import { allProducts, PRODUCT_SORTS } from "@/server/products";
import { allSuppliers, SUPPLIER_SORTS } from "@/server/suppliers";
import type { PermissionContext } from "@/server/rbac";
import type { Db } from "@/server/db";

const CUSTOMER_COLUMNS: ExportColumn[] = [
  { key: "name", label: "Name" },
  { key: "phone", label: "Phone" },
  { key: "email", label: "Email" },
  { key: "address", label: "Address" },
  { key: "taxNumber", label: "Tax number" },
  { key: "notes", label: "Notes" },
  { key: "creditLimit", label: "Credit limit" },
  { key: "paymentTermsDays", label: "Payment terms (days)" },
  { key: "tags", label: "Tags" },
  { key: "archived", label: "Archived" },
];

const PRODUCT_COLUMNS: ExportColumn[] = [
  { key: "name", label: "Name" },
  { key: "sku", label: "SKU" },
  { key: "barcode", label: "Barcode" },
  { key: "category", label: "Category" },
  { key: "unit", label: "Unit" },
  { key: "price", label: "Price" },
  { key: "cost", label: "Cost" },
  { key: "taxRate", label: "Tax rate" },
  { key: "trackStock", label: "Track stock" },
  { key: "tags", label: "Tags" },
  { key: "archived", label: "Archived" },
];

const SUPPLIER_COLUMNS: ExportColumn[] = [
  { key: "name", label: "Name" },
  { key: "phone", label: "Phone" },
  { key: "email", label: "Email" },
  { key: "address", label: "Address" },
  { key: "notes", label: "Notes" },
  { key: "archived", label: "Archived" },
];

const money = (minor: number) => (minor / 100).toFixed(2);

async function rowsFor(db: Db, ctx: PermissionContext, entity: string, params: ReturnType<typeof parseListParams>) {
  if (entity === "customers") {
    const rows = await allCustomers(db, ctx, params);
    const data: ExportRow[] = rows.map((row) => ({
      name: row.name,
      phone: row.phone,
      email: row.email,
      address: row.address,
      taxNumber: row.taxNumber,
      notes: row.notes,
      creditLimit: money(row.creditLimitMinor),
      paymentTermsDays: row.paymentTermsDays,
      tags: row.tags,
      archived: row.archivedAt !== null,
    }));
    return { columns: CUSTOMER_COLUMNS, data, label: "Customers", name: "customers" };
  }
  if (entity === "products") {
    const rows = await allProducts(db, ctx, params);
    const data: ExportRow[] = rows.map((row) => ({
      name: row.name,
      sku: row.sku,
      barcode: row.barcode,
      category: row.categoryName ?? "",
      unit: row.unit,
      price: money(row.priceMinor),
      cost: money(row.costMinor),
      taxRate: row.taxRateName ?? "",
      trackStock: row.trackStock,
      tags: row.tags,
      archived: row.archivedAt !== null,
    }));
    return { columns: PRODUCT_COLUMNS, data, label: "Products", name: "products" };
  }
  if (entity === "suppliers") {
    const rows = await allSuppliers(db, ctx, params);
    const data: ExportRow[] = rows.map((row) => ({
      name: row.name,
      phone: row.phone,
      email: row.email,
      address: row.address,
      notes: row.notes,
      archived: row.archivedAt !== null,
    }));
    return { columns: SUPPLIER_COLUMNS, data, label: "Suppliers", name: "suppliers" };
  }
  throw new ValidationError("Unknown export type");
}

export async function GET(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    const db = database();
    const { businessId } = await context.params;
    const ctx = await requireBusiness(db, request, businessId, "export.data");
    const url = new URL(request.url);
    const entity = url.searchParams.get("entity") ?? "";
    const format = url.searchParams.get("format") === "xlsx" ? "xlsx" : "csv";
    const sorts =
      entity === "customers" ? CUSTOMER_SORTS : entity === "products" ? PRODUCT_SORTS : SUPPLIER_SORTS;
    const params = parseListParams(url, { sorts, defaultSort: "name" });
    params.archived = url.searchParams.get("archived") === "all" ? "all" : params.archived;

    const exportData = await rowsFor(db, ctx, entity, params);
    const timezone = await withTenant(db, ctx, async (tx) => (await reportBusiness(tx, businessId)).timezone);
    const stamp = localDateIn(timezone);
    const fileName = `${safeFileName(exportData.name)}-${stamp}.${format}`;

    if (format === "xlsx") {
      const bytes = await toXlsx(exportData.columns, exportData.data, exportData.label);
      return new Response(streamBytes(bytes), {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${fileName}"`,
          "Cache-Control": "no-store",
        },
      });
    }
    return new Response(streamBytes(new TextEncoder().encode(toCsv(exportData.columns, exportData.data))), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
