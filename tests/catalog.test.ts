/**
 * Phase 1b-ii: customers, products, suppliers, custom fields, import/undo,
 * search, saved views, export and the new permissions — all through the same
 * services the API calls, as `app_user` with RLS forced.
 */

import { describe, expect, test, setDefaultTimeout } from "bun:test";
import {
  bulkCustomers,
  createCustomer,
  findCustomerDuplicates,
  getCustomer,
  listCustomers,
  setCustomerArchived,
  updateCustomer,
} from "../src/server/customers";
import {
  createProduct,
  listProducts,
  setProductArchived,
  updateProduct,
} from "../src/server/products";
import { createSupplier, listSuppliers, setSupplierArchived } from "../src/server/suppliers";
import { createCatalogItem, listCatalog, normalizeTags } from "../src/server/catalog";
import { createField, listFields } from "../src/server/fields";
import { analyzeImport, commitImport, parseCsv, parseSpreadsheet, suggestMapping, undoImport } from "../src/server/imports";
import { searchBusiness } from "../src/server/search";
import { deleteView, listViews, saveView } from "../src/server/views";
import { allCustomers } from "../src/server/customers";
import { toCsv, toXlsx } from "../src/server/list-query";
import type { ListParams } from "../src/server/list-query";
import { withTenant } from "../src/server/db";
import { requireContext } from "../src/server/businesses";
import { ForbiddenError, NotFoundError, ValidationError } from "../src/server/errors";
import { ROLE_PERMISSIONS } from "../src/server/rbac";
import { freshDatabase } from "./support/db";
import { addMemberAsOwner, ownerWithBusiness, verifiedUser } from "./support/fixtures";

// A migrated PGlite database and a 5,000-row import both exceed Bun's 5s default
// on a slow machine; 30s keeps plain `bun test` reliable without hiding a hang.
setDefaultTimeout(30_000);

const params = (overrides: Partial<ListParams> = {}): ListParams => ({
  page: 1,
  pageSize: 25,
  sort: "name",
  dir: "asc",
  q: "",
  archived: "active",
  tag: "",
  categoryId: "",
  ...overrides,
});

describe("customers", () => {
  test("create, edit, archive and restore keep financial history", async () => {
    const { db } = await freshDatabase();
    const { ctx } = await ownerWithBusiness(db, "Cedar");
    const customer = await createCustomer(db, ctx, {
      name: "Amina Traders",
      phone: "+971 50 111 2233",
      email: "amina@example.test",
      address: "Deira",
      taxNumber: "100123456700003",
      notes: "Pays monthly",
      creditLimitMinor: 500_000,
      paymentTermsDays: 30,
      tags: ["wholesale", "vip"],
    });
    expect(customer.creditLimitMinor).toBe(500_000);
    expect(customer.tags).toEqual(["wholesale", "vip"]);

    // The tags became owner-managed vocabulary.
    const catalog = await listCatalog(db, ctx);
    expect(catalog.tags.map((tag) => tag.name).sort()).toEqual(["vip", "wholesale"]);

    const updated = await updateCustomer(db, ctx, customer.id, { name: "Amina Trading", notes: "Prefers email" });
    expect(updated.name).toBe("Amina Trading");

    const archived = await setCustomerArchived(db, ctx, customer.id, true);
    expect(archived.archivedAt).not.toBeNull();
    expect((await listCustomers(db, ctx, params())).total).toBe(0);
    expect((await listCustomers(db, ctx, params({ archived: "archived" }))).total).toBe(1);
    // Still readable, so an invoice can always render its customer.
    expect((await getCustomer(db, ctx, customer.id)).name).toBe("Amina Trading");

    await setCustomerArchived(db, ctx, customer.id, false);
    expect((await listCustomers(db, ctx, params())).total).toBe(1);

    const audit = await withTenant(db, ctx, (tx) =>
      tx.query<{ action: string; before: unknown; after: unknown }>(
        `select action, before, after from audit_log where entity = 'customer' order by created_at asc`,
      ),
    );
    expect(audit.map((row) => row.action)).toEqual([
      "customer.create",
      "customer.update",
      "customer.archive",
      "customer.restore",
    ]);
    const change = audit.find((row) => row.action === "customer.update")!;
    expect(JSON.stringify(change.before)).toContain("Amina Traders");
    expect(JSON.stringify(change.after)).toContain("Amina Trading");
  });

  test("duplicates by phone or email are reported, not silently merged", async () => {
    const { db } = await freshDatabase();
    const { ctx } = await ownerWithBusiness(db, "Duplicates");
    const first = await createCustomer(db, ctx, { name: "Bilal", phone: "+971500000001", email: "bilal@example.test" });
    const second = await createCustomer(db, ctx, { name: "Bilal Two", phone: "+971 50 000 0001" });

    const byPhone = await findCustomerDuplicates(db, ctx, { phone: "+971 50 000 0001" });
    expect(byPhone.map((row) => row.id)).toContain(first.id);
    expect(byPhone.map((row) => row.id)).toContain(second.id);

    const byEmail = await findCustomerDuplicates(db, ctx, { email: "BILAL@example.test" });
    expect(byEmail.map((row) => row.id)).toEqual([first.id]);

    const excluded = await findCustomerDuplicates(db, ctx, { phone: "+971500000001", excludeId: first.id });
    expect(excluded.map((row) => row.id)).toEqual([second.id]);
  });

  test("validation rejects bad email, negative credit and unknown custom fields", async () => {
    const { db } = await freshDatabase();
    const { ctx } = await ownerWithBusiness(db, "Strict");
    await expect(createCustomer(db, ctx, { name: "Bad email", email: "nope" })).rejects.toBeInstanceOf(ValidationError);
    await expect(createCustomer(db, ctx, { name: "" })).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createCustomer(db, ctx, { name: "Negative", creditLimitMinor: -1 }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createCustomer(db, ctx, { name: "Unknown field", customFields: { size: "large" } }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  test("bulk archive touches only the named rows", async () => {
    const { db } = await freshDatabase();
    const { ctx } = await ownerWithBusiness(db, "Bulk");
    const rows = await Promise.all(
      ["A", "B", "C"].map((name) => createCustomer(db, ctx, { name: `Customer ${name}` })),
    );
    await bulkCustomers(db, ctx, { ids: [rows[0]!.id, rows[1]!.id], action: "archive" });
    const active = await listCustomers(db, ctx, params());
    expect(active.rows.map((row) => row.name)).toEqual(["Customer C"]);
    await bulkCustomers(db, ctx, { ids: [rows[0]!.id, rows[1]!.id], action: "restore" });
    expect((await listCustomers(db, ctx, params())).total).toBe(3);
  });

  test("list paginates, sorts and searches on the server", async () => {
    const { db } = await freshDatabase();
    const { ctx } = await ownerWithBusiness(db, "Paging");
    for (const name of ["Delta", "Alpha", "Charlie", "Bravo"]) {
      await createCustomer(db, ctx, { name, phone: `+9715${name.length}000000` });
    }
    const first = await listCustomers(db, ctx, params({ pageSize: 2 }));
    expect(first.rows.map((row) => row.name)).toEqual(["Alpha", "Bravo"]);
    expect(first.total).toBe(4);
    const second = await listCustomers(db, ctx, params({ pageSize: 2, page: 2 }));
    expect(second.rows.map((row) => row.name)).toEqual(["Charlie", "Delta"]);
    const desc = await listCustomers(db, ctx, params({ dir: "desc", pageSize: 1 }));
    expect(desc.rows[0]!.name).toBe("Delta");
    const search = await listCustomers(db, ctx, params({ q: "char" }));
    expect(search.rows.map((row) => row.name)).toEqual(["Charlie"]);
  });
});

describe("custom fields", () => {
  test("types are validated on write and unknown keys refused", async () => {
    const { db } = await freshDatabase();
    const { ctx } = await ownerWithBusiness(db, "Fields");
    await createField(db, ctx, { entity: "customer", label: "Loyalty tier", kind: "select", options: ["Gold", "Silver"] });
    await createField(db, ctx, { entity: "customer", label: "Birthday", kind: "date" });
    await createField(db, ctx, { entity: "customer", label: "Visits", kind: "number" });
    await createField(db, ctx, { entity: "customer", label: "Credit approved", kind: "checkbox" });

    const created = await createCustomer(db, ctx, {
      name: "With fields",
      customFields: { loyalty_tier: "Gold", birthday: "1990-04-02", visits: 12, credit_approved: true },
    });
    expect(created.customFields).toEqual({
      loyalty_tier: "Gold",
      birthday: "1990-04-02",
      visits: 12,
      credit_approved: true,
    });

    await expect(
      createCustomer(db, ctx, { name: "Bad select", customFields: { loyalty_tier: "Bronze" } }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createCustomer(db, ctx, { name: "Bad date", customFields: { birthday: "next Friday" } }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createCustomer(db, ctx, { name: "Bad number", customFields: { visits: "many" } }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createCustomer(db, ctx, { name: "Bad key", customFields: { not_a_field: 1 } }),
    ).rejects.toBeInstanceOf(ValidationError);

    // Fields are per entity: a product cannot use a customer field.
    const fields = await listFields(db, ctx);
    expect(fields.filter((field) => field.entity === "customer")).toHaveLength(4);
  });
});

describe("products and suppliers", () => {
  test("money is minor units, SKUs are unique and archive hides the row", async () => {
    const { db } = await freshDatabase();
    const { ctx } = await ownerWithBusiness(db, "Goods");
    const category = await createCatalogItem(db, ctx, "categories", { name: "Drinks" });
    await createCatalogItem(db, ctx, "units", { name: "bottle", symbol: "btl" });

    const product = await createProduct(db, ctx, {
      name: "Cola 330ml",
      sku: "COLA-330",
      categoryId: category.id,
      unit: "bottle",
      priceMinor: 250,
      costMinor: 150,
      trackStock: true,
      variants: [{ name: "Can", sku: "COLA-330-CAN", priceMinor: 225 }],
      tags: ["cold"],
    });
    expect(product.priceMinor).toBe(250);
    expect(product.categoryName).toBe("Drinks");
    expect(product.variants[0]!.priceMinor).toBe(225);

    await expect(
      createProduct(db, ctx, { name: "Duplicate SKU", sku: "cola-330" }),
    ).rejects.toMatchObject({ code: "conflict" });

    const edited = await updateProduct(db, ctx, product.id, { priceMinor: 300 });
    expect(edited.priceMinor).toBe(300);

    await setProductArchived(db, ctx, product.id, true);
    expect((await listProducts(db, ctx, params())).total).toBe(0);
    expect((await listProducts(db, ctx, params({ archived: "archived" }))).total).toBe(1);

    await expect(
      createProduct(db, ctx, { name: "Unknown category", categoryId: "00000000-0000-0000-0000-000000000000" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(createProduct(db, ctx, { name: "Bad unit", unit: "pallet" })).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createProduct(db, ctx, { name: "Bad price", priceMinor: 12.5 }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  test("suppliers list, edit and archive", async () => {
    const { db } = await freshDatabase();
    const { ctx } = await ownerWithBusiness(db, "Supply");
    const supplier = await createSupplier(db, ctx, { name: "Gulf Imports", phone: "+97140000000", email: "gulf@example.test" });
    const found = await listSuppliers(db, ctx, params({ q: "gulf" }));
    expect(found.rows.map((row) => row.id)).toEqual([supplier.id]);
    await setSupplierArchived(db, ctx, supplier.id, true);
    expect((await listSuppliers(db, ctx, params())).total).toBe(0);
    expect((await listSuppliers(db, ctx, params({ archived: "all" }))).total).toBe(1);
  });
});

describe("spreadsheet import", () => {
  test("CSV quoting and header mapping", () => {
    const rows = parseCsv('Name,Notes\n"Traders, LLC","Line one\nLine two"\n');
    expect(rows).toEqual([
      ["Name", "Notes"],
      ["Traders, LLC", "Line one\nLine two"],
    ]);
    expect(suggestMapping("customers", ["Name", "Phone", "E-mail"])).toEqual({
      name: "Name",
      phone: "Phone",
      email: "E-mail",
    });
  });

  test("dry run reports per-row errors and commit refuses them", async () => {
    const { db } = await freshDatabase();
    const { ctx, businessId } = await ownerWithBusiness(db, "Dry");
    const csv = ["Name,Email,Credit limit", "Good one,good@example.test,100", ",bad@example.test,5", "No email,nope,10"].join(
      "\n",
    );
    const sheet = await parseSpreadsheet("customers.csv", new TextEncoder().encode(csv));
    const { report } = await analyzeImport(db, ctx, {
      entity: "customers",
      sheet,
      mapping: { name: "Name", email: "Email", creditLimit: "Credit limit" },
    });
    expect(report.totalRows).toBe(3);
    expect(report.validRows).toBe(1);
    expect(report.invalidRows).toBe(2);
    expect(report.errors.map((error) => error.row).sort()).toEqual([3, 4]);

    await expect(
      commitImport(db, ctx, {
        entity: "customers",
        fileName: "customers.csv",
        sheet,
        mapping: { name: "Name", email: "Email", creditLimit: "Credit limit" },
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    // Nothing was written by the refused commit.
    expect((await listCustomers(db, ctx, params())).total).toBe(0);
    expect((await listCustomers(db, ctx, params({ archived: "all" }))).total).toBe(0);
    expect(businessId).toBeTruthy();
  });

  test("5,000 rows commit in one go and undo archives only that import", async () => {
    const { db } = await freshDatabase();
    const { ctx } = await ownerWithBusiness(db, "Bulk import");
    const keeper = await createCustomer(db, ctx, { name: "Typed by hand" });

    const lines = ["Name,Phone,Email,Credit limit"];
    for (let index = 0; index < 5_000; index += 1) {
      lines.push(`Imported ${index},+9715${String(index).padStart(7, "0")},import${index}@example.test,${index % 500}`);
    }
    const sheet = await parseSpreadsheet("big.csv", new TextEncoder().encode(lines.join("\n")));
    expect(sheet.rows).toHaveLength(5_000);

    const result = await commitImport(db, ctx, {
      entity: "customers",
      fileName: "big.csv",
      sheet,
      mapping: { name: "Name", phone: "Phone", email: "Email", creditLimit: "Credit limit" },
    });
    expect(result.createdRows).toBe(5_000);
    expect((await listCustomers(db, ctx, params())).total).toBe(5_001);
    expect((await listCustomers(db, ctx, params({ q: "Imported 4999" }))).total).toBe(1);

    const undo = await undoImport(db, ctx, result.importId);
    expect(undo.archived).toBe(5_000);
    const active = await listCustomers(db, ctx, params());
    expect(active.total).toBe(1);
    expect(active.rows[0]!.id).toBe(keeper.id);
    expect((await listCustomers(db, ctx, params({ archived: "archived" }))).total).toBe(5_000);

    const record = await withTenant(db, ctx, (tx) =>
      tx.query<{ status: string; created_rows: number }>(`select status, created_rows from imports where id = $1`, [
        result.importId,
      ]),
    );
    expect(record[0]!.status).toBe("undone");
    expect(record[0]!.created_rows).toBe(5_000);
    await expect(undoImport(db, ctx, result.importId)).rejects.toBeInstanceOf(ValidationError);
  });

  test("product import rejects duplicate SKUs inside the file", async () => {
    const { db } = await freshDatabase();
    const { ctx } = await ownerWithBusiness(db, "SKU import");
    const csv = ["Name,SKU,Price", "One,SKU-1,10", "Two,sku-1,12"].join("\n");
    const sheet = await parseSpreadsheet("products.csv", new TextEncoder().encode(csv));
    const { report } = await analyzeImport(db, ctx, {
      entity: "products",
      sheet,
      mapping: { name: "Name", sku: "SKU", price: "Price" },
    });
    expect(report.validRows).toBe(1);
    expect(report.invalidRows).toBe(1);
    expect(report.errors[0]!.message).toContain("repeated");
  });
});

describe("search, views and export", () => {
  test("search finds rows and pages, and never crosses tenants", async () => {
    const { db } = await freshDatabase();
    const first = await ownerWithBusiness(db, "Search one");
    const second = await ownerWithBusiness(db, "Search two");
    await createCustomer(db, first.ctx, { name: "Zainab Pharmacy", phone: "+971500000123" });
    await createProduct(db, first.ctx, { name: "Paracetamol 500", sku: "PARA-500", priceMinor: 500 });
    await createSupplier(db, first.ctx, { name: "Zainab Supplies" });

    const hits = await searchBusiness(db, first.ctx, "zainab");
    expect(hits.hits.map((hit) => hit.kind).sort()).toEqual(["customer", "supplier"]);
    const product = await searchBusiness(db, first.ctx, "para");
    expect(product.hits[0]!.kind).toBe("product");
    const page = await searchBusiness(db, first.ctx, "suppli");
    expect(page.hits.some((hit) => hit.kind === "page" && hit.href === "/suppliers")).toBe(true);

    const other = await searchBusiness(db, second.ctx, "zainab");
    expect(other.hits).toEqual([]);
    expect((await searchBusiness(db, first.ctx, "z")).hits).toEqual([]);
  });

  test("saved views are private to the member who saved them", async () => {
    const { db } = await freshDatabase();
    const { ctx, businessId } = await ownerWithBusiness(db, "Views");
    const colleague = await verifiedUser(db, "colleague@example.test");
    await addMemberAsOwner(db, ctx, colleague.email, "manager");
    const colleagueCtx = await requireContext(db, colleague.userId, businessId, "business.read");

    const saved = await saveView(db, ctx, "customers", { name: "VIPs", query: { tag: "vip", archived: "active" } });
    expect(saved.query).toEqual({ tag: "vip", archived: "active" });
    expect((await listViews(db, ctx, "customers")).map((view) => view.name)).toEqual(["VIPs"]);
    expect(await listViews(db, colleagueCtx, "customers")).toEqual([]);

    await expect(deleteView(db, colleagueCtx, saved.id)).rejects.toBeInstanceOf(NotFoundError);
    await deleteView(db, ctx, saved.id);
    expect(await listViews(db, ctx, "customers")).toEqual([]);
  });

  test("export rows are tenant-scoped and CSV escapes commas", async () => {
    const { db } = await freshDatabase();
    const first = await ownerWithBusiness(db, "Export one");
    const second = await ownerWithBusiness(db, "Export two");
    await createCustomer(db, first.ctx, { name: "Traders, LLC", phone: "+971500000999" });
    await createCustomer(db, second.ctx, { name: "Other business", phone: "+971500000998" });

    const rows = await allCustomers(db, first.ctx, params());
    expect(rows.map((row) => row.name)).toEqual(["Traders, LLC"]);
    const csv = toCsv(
      [
        { key: "name", label: "Name" },
        { key: "phone", label: "Phone" },
      ],
      rows.map((row) => ({ name: row.name, phone: row.phone })),
    );
    expect(csv).toContain('"Traders, LLC"');
    expect(csv).not.toContain("Other business");
  });

  test("tag normalisation de-duplicates case-insensitively", async () => {
    const { db } = await freshDatabase();
    const { ctx, businessId } = await ownerWithBusiness(db, "Tags");
    const tags = await withTenant(db, ctx, (tx) => normalizeTags(tx, businessId, ["VIP", "vip", " ", "Bulk"]));
    expect(tags).toEqual(["VIP", "Bulk"]);
    await expect(withTenant(db, ctx, (tx) => normalizeTags(tx, businessId, "vip"))).rejects.toBeInstanceOf(
      ValidationError,
    );
  });
});

describe("Excel files", () => {
  test("an .xlsx workbook is parsed and imported like a CSV", async () => {
    const XLSX = await import("xlsx");
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      book,
      XLSX.utils.aoa_to_sheet([
        ["Name", "Phone", "Email"],
        ["Excel customer", "+971500000321", "excel@example.test"],
      ]),
      "Customers",
    );
    const bytes = new Uint8Array(XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer);

    const parsed = await parseSpreadsheet("customers.xlsx", bytes);
    expect(parsed.headers).toEqual(["Name", "Phone", "Email"]);
    expect(parsed.rows).toEqual([["Excel customer", "+971500000321", "excel@example.test"]]);

    const { db } = await freshDatabase();
    const { ctx } = await ownerWithBusiness(db, "Excel");
    const result = await commitImport(db, ctx, {
      entity: "customers",
      fileName: "customers.xlsx",
      sheet: parsed,
      mapping: suggestMapping("customers", parsed.headers),
    });
    expect(result.createdRows).toBe(1);
    const saved = await listCustomers(db, ctx, params({ q: "Excel customer" }));
    expect(saved.rows[0]!.email).toBe("excel@example.test");
  });

  test("an Excel export opens with the same headers and values", async () => {
    const XLSX = await import("xlsx");
    const bytes = await toXlsx(
      [
        { key: "name", label: "Name" },
        { key: "price", label: "Price" },
      ],
      [{ name: "Traders, LLC", price: "42.50" }],
      "Products",
    );
    const book = XLSX.read(bytes, { type: "buffer" });
    const sheet = book.Sheets[book.SheetNames[0]!]!;
    const rows = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: "" });
    expect(rows).toEqual([
      ["Name", "Price"],
      ["Traders, LLC", "42.50"],
    ]);
  });
});

describe("tenant isolation and permissions", () => {
  test("another business cannot read, edit or duplicate a customer", async () => {
    const { db } = await freshDatabase();
    const first = await ownerWithBusiness(db, "Isolated one");
    const second = await ownerWithBusiness(db, "Isolated two");
    const customer = await createCustomer(db, first.ctx, { name: "Private customer", phone: "+971500000777" });

    await expect(getCustomer(db, second.ctx, customer.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(updateCustomer(db, second.ctx, customer.id, { name: "Hijacked" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(setCustomerArchived(db, second.ctx, customer.id, true)).rejects.toBeInstanceOf(NotFoundError);
    expect(await findCustomerDuplicates(db, second.ctx, { phone: "+971500000777" })).toEqual([]);
    expect((await listCustomers(db, second.ctx, params({ archived: "all" }))).total).toBe(0);
  });

  test("another business cannot undo an import or see its rows", async () => {
    const { db } = await freshDatabase();
    const first = await ownerWithBusiness(db, "Import one");
    const second = await ownerWithBusiness(db, "Import two");
    const sheet = await parseSpreadsheet("rows.csv", new TextEncoder().encode("Name\nFirst import row"));
    const result = await commitImport(db, first.ctx, {
      entity: "customers",
      fileName: "rows.csv",
      sheet,
      mapping: { name: "Name" },
    });

    expect((await listCustomers(db, second.ctx, params({ archived: "all" }))).total).toBe(0);
    await expect(undoImport(db, second.ctx, result.importId)).rejects.toBeInstanceOf(NotFoundError);
    // The refused undo left the first business's row alone.
    expect((await listCustomers(db, first.ctx, params())).total).toBe(1);
  });

  test("role matrix covers the new permissions", async () => {
    expect(ROLE_PERMISSIONS.sales).not.toContain("products.write");
    expect(ROLE_PERMISSIONS.sales).toContain("customers.write");
    expect(ROLE_PERMISSIONS.viewer).not.toContain("import.run");
    expect(ROLE_PERMISSIONS.accountant).toContain("export.data");
    expect(ROLE_PERMISSIONS.accountant).not.toContain("customers.write");
    expect(ROLE_PERMISSIONS.manager).toContain("import.run");

    const { db } = await freshDatabase();
    const { ctx, businessId } = await ownerWithBusiness(db, "Roles");
    const member = await verifiedUser(db, "viewer@example.test");
    await addMemberAsOwner(db, ctx, member.email, "viewer");
    await expect(requireContext(db, member.userId, businessId, "customers.write")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(requireContext(db, member.userId, businessId, "import.run")).rejects.toBeInstanceOf(ForbiddenError);
  });
});
