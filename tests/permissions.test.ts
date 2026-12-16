import { describe, expect, test , setDefaultTimeout } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { requireContext } from "../src/server/businesses";
import { ForbiddenError, NotFoundError } from "../src/server/errors";
import {
  ENDPOINT_POLICIES,
  ROLES,
  ROLE_PERMISSIONS,
  can,
  policyFor,
  type EndpointKey,
  type Role,
} from "../src/server/rbac";
import { freshDatabase } from "./support/db";
import { addMemberAsOwner, ownerWithBusiness, verifiedUser } from "./support/fixtures";

// Bun applies the default timeout per test file, and a migrated PGlite database
// takes 5–9 seconds on a slow machine (the slowest measured test was 7.5s), past
// Bun’s 5s default. 30s keeps plain `bun test` reliable without hiding a hang.
setDefaultTimeout(30_000);

const API_ROOT = path.join(process.cwd(), "src", "app", "api");

async function routeFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await routeFiles(full)));
    else if (entry.name === "route.ts") files.push(full);
  }
  return files;
}

function endpointKeyFor(file: string, method: string): string {
  const relative = path.relative(API_ROOT, path.dirname(file)).split(path.sep).filter(Boolean);
  const segments = relative.map((segment) =>
    segment.startsWith("[") && segment.endsWith("]") ? `:${segment.slice(1, -1)}` : segment,
  );
  return `${method} /api/${segments.join("/")}`.replace(/\/$/, "");
}

async function declaredMethods(file: string): Promise<string[]> {
  const source = await readFile(file, "utf8");
  return [...source.matchAll(/export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b/g)].map(
    (match) => match[1]!,
  );
}

describe("route coverage", () => {
  test("every exported route handler has an entry in ENDPOINT_POLICIES", async () => {
    const files = await routeFiles(API_ROOT);
    expect(files.length).toBeGreaterThan(0);

    const missing: string[] = [];
    for (const file of files) {
      for (const method of await declaredMethods(file)) {
        const key = endpointKeyFor(file, method);
        if (!(key in ENDPOINT_POLICIES)) missing.push(key);
      }
    }

    expect(missing).toEqual([]);
  });

  test("no policy names a route that does not exist", async () => {
    const files = await routeFiles(API_ROOT);
    const declared = new Set<string>();
    for (const file of files) {
      for (const method of await declaredMethods(file)) declared.add(endpointKeyFor(file, method));
    }

    const known = Object.keys(ENDPOINT_POLICIES).filter((key) => !(key in Object.fromEntries([...declared].map((k) => [k, true]))));
    expect(known).toEqual([]);
  });
});

describe("role permission matrix", () => {
  const endpoints = Object.keys(ENDPOINT_POLICIES) as EndpointKey[];

  const INVOICE_READS: EndpointKey[] = [
    "GET /api/businesses/:businessId/invoices",
    "GET /api/businesses/:businessId/invoices/:invoiceId",
    "GET /api/businesses/:businessId/invoices/:invoiceId/pdf",
    "GET /api/businesses/:businessId/payment-methods",
    "GET /api/businesses/:businessId/payments",
    "GET /api/businesses/:businessId/credit-notes",
    "GET /api/businesses/:businessId/credit-notes/:creditNoteId",
    "GET /api/businesses/:businessId/credit-notes/:creditNoteId/pdf",
  ];
  const INVOICE_WRITES: EndpointKey[] = [
    "POST /api/businesses/:businessId/invoices",
    "PATCH /api/businesses/:businessId/invoices/:invoiceId",
    "POST /api/businesses/:businessId/invoices/:invoiceId/finalize",
    "POST /api/businesses/:businessId/payments",
    "POST /api/businesses/:businessId/payments/:paymentId/reverse",
  ];
  const INVOICE_SHARE: EndpointKey[] = [
    "POST /api/businesses/:businessId/invoices/:invoiceId/share",
    "DELETE /api/businesses/:businessId/invoices/:invoiceId/share",
    "POST /api/businesses/:businessId/invoices/:invoiceId/email",
  ];

  // Reads need only business.read, so every member may open a list or a record.
  const READS: EndpointKey[] = [
    "GET /api/businesses/:businessId/customers",
    "GET /api/businesses/:businessId/customers/duplicates",
    "GET /api/businesses/:businessId/customers/:customerId",
    "GET /api/businesses/:businessId/customers/:customerId/ledger",
    "GET /api/businesses/:businessId/products",
    "GET /api/businesses/:businessId/products/:productId",
    "GET /api/businesses/:businessId/suppliers",
    "GET /api/businesses/:businessId/catalog",
    "GET /api/businesses/:businessId/fields",
    "GET /api/businesses/:businessId/search",
    "GET /api/businesses/:businessId/views",
    "POST /api/businesses/:businessId/views",
    "DELETE /api/businesses/:businessId/views/:viewId",
    "GET /api/businesses/:businessId/dashboard",
    "GET /api/businesses/:businessId/reports",
    "GET /api/businesses/:businessId/reports/:reportId",
    "GET /api/businesses/:businessId/reports/:reportId/drilldown",
    "GET /api/businesses/:businessId/checklist",
    "GET /api/businesses/:businessId/expenses",
    "GET /api/businesses/:businessId/expenses/:expenseId",
    "GET /api/businesses/:businessId/expenses/:expenseId/attachments",
    "GET /api/businesses/:businessId/expenses/:expenseId/attachments/:attachmentId",
    "GET /api/businesses/:businessId/expense-categories",
    "GET /api/businesses/:businessId/expense-templates",
    "GET /api/businesses/:businessId/accounts",
    "GET /api/businesses/:businessId/accounts/:accountId/statement",
    "GET /api/businesses/:businessId/account-transfers",
    ...INVOICE_READS,
  ];
  const CUSTOMER_WRITES: EndpointKey[] = [
    "POST /api/businesses/:businessId/customers",
    "PATCH /api/businesses/:businessId/customers/bulk",
    "PATCH /api/businesses/:businessId/customers/:customerId",
    "DELETE /api/businesses/:businessId/customers/:customerId",
  ];
  const PRODUCT_WRITES: EndpointKey[] = [
    "POST /api/businesses/:businessId/products",
    "PATCH /api/businesses/:businessId/products/bulk",
    "PATCH /api/businesses/:businessId/products/:productId",
    "DELETE /api/businesses/:businessId/products/:productId",
    "POST /api/businesses/:businessId/suppliers",
    "PATCH /api/businesses/:businessId/suppliers/:supplierId",
    "DELETE /api/businesses/:businessId/suppliers/:supplierId",
    "POST /api/businesses/:businessId/catalog",
  ];
  const IMPORT_WRITES: EndpointKey[] = [
    "POST /api/businesses/:businessId/imports",
    "POST /api/businesses/:businessId/imports/:importId/undo",
  ];
  const EXPORT: EndpointKey = "GET /api/businesses/:businessId/export";
  const STATEMENT_EXPORT: EndpointKey = "GET /api/businesses/:businessId/customers/:customerId/statement";
  const LEDGER_POST: EndpointKey = "POST /api/businesses/:businessId/customers/:customerId/opening-balance";
  const WRITE_OFFS: EndpointKey[] = [
    "POST /api/businesses/:businessId/customers/:customerId/write-off",
    "POST /api/businesses/:businessId/customers/:customerId/write-offs/:writeOffId/reverse",
  ];
  const REMINDER: EndpointKey = "POST /api/businesses/:businessId/customers/:customerId/reminder";
  const EXPENSE_WRITES: EndpointKey[] = [
    "POST /api/businesses/:businessId/expenses",
    "POST /api/businesses/:businessId/expenses/:expenseId/reverse",
    "POST /api/businesses/:businessId/expenses/:expenseId/attachments",
    "POST /api/businesses/:businessId/expense-categories",
    "POST /api/businesses/:businessId/expense-templates",
    "PATCH /api/businesses/:businessId/expense-templates/:templateId",
  ];
  const EXPENSE_APPROVALS: EndpointKey[] = [
    "POST /api/businesses/:businessId/expenses/:expenseId/approve",
    "POST /api/businesses/:businessId/expenses/:expenseId/reject",
  ];
  const ACCOUNT_WRITES: EndpointKey[] = [
    "POST /api/businesses/:businessId/accounts/:accountId/opening-balance",
    "POST /api/businesses/:businessId/account-transfers",
  ];
  const EXPENSE_EXPORTS: EndpointKey[] = [
    "GET /api/businesses/:businessId/expenses/export",
    "GET /api/businesses/:businessId/accounts/:accountId/export",
  ];
  const EXPENSE_SETTINGS: EndpointKey = "GET /api/businesses/:businessId/expenses/settings";
  const REPORT_EXPORTS: EndpointKey[] = ["GET /api/businesses/:businessId/reports/:reportId/export"];

  const allowedFor: Record<Role, EndpointKey[]> = {
    owner: endpoints,
    admin: endpoints,
    manager: [
      ...READS,
      ...CUSTOMER_WRITES,
      ...PRODUCT_WRITES,
      ...IMPORT_WRITES,
      ...INVOICE_WRITES,
      ...INVOICE_SHARE,
      EXPORT,
      STATEMENT_EXPORT,
      LEDGER_POST,
      ...WRITE_OFFS,
      REMINDER,
      ...EXPENSE_WRITES,
      ...EXPENSE_APPROVALS,
      ...ACCOUNT_WRITES,
      ...EXPENSE_EXPORTS,
      ...REPORT_EXPORTS,
      EXPENSE_SETTINGS,
      "POST /api/businesses/:businessId/credit-notes",
      "GET /api/businesses/:businessId/members",
      "GET /api/businesses/:businessId/trial-balance",
      "GET /api/businesses/:businessId/reconciliation",
      "POST /api/businesses/:businessId/journal",
      "GET /api/businesses/:businessId/invoice-settings",
    ],
    sales: [
      ...READS,
      ...CUSTOMER_WRITES,
      ...INVOICE_WRITES,
      ...INVOICE_SHARE,
      EXPORT,
      STATEMENT_EXPORT,
      ...EXPENSE_EXPORTS,
      ...REPORT_EXPORTS,
      REMINDER,
      "GET /api/businesses/:businessId/members",
    ],
    accountant: [
      ...READS,
      ...INVOICE_SHARE,
      EXPORT,
      STATEMENT_EXPORT,
      ...EXPENSE_EXPORTS,
      ...REPORT_EXPORTS,
      ...WRITE_OFFS,
      REMINDER,
      "POST /api/businesses/:businessId/credit-notes",
      "GET /api/businesses/:businessId/audit",
      "GET /api/businesses/:businessId/trial-balance",
      "GET /api/businesses/:businessId/reconciliation",
      "GET /api/onboarding",
      "POST /api/onboarding",
    ],
    viewer: READS,
  };

  for (const role of ROLES) {
    test(`${role} is allowed exactly the intended endpoints`, () => {
      for (const endpoint of endpoints) {
        const required = policyFor(endpoint);
        const allowed = required === null ? true : can(role, required);
        expect({ endpoint, allowed }).toEqual({
          endpoint,
          allowed: required === null || allowedFor[role].includes(endpoint),
        });
      }
    });
  }

  test("only the owner can manage billing", () => {
    expect(can("owner", "billing.manage")).toBe(true);
    expect(can("admin", "billing.manage")).toBe(false);
    for (const role of ROLES.filter((entry) => entry !== "owner")) {
      expect(ROLE_PERMISSIONS[role]).not.toContain("billing.manage");
    }
  });
});

describe("enforcement against the database", () => {
  test("a viewer cannot invite, and a non-member cannot even see the business", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Alpha Trading");
    const viewer = await verifiedUser(db, "viewer@example.test");
    await addMemberAsOwner(db, owner.ctx, viewer.email, "viewer");

    await expect(
      requireContext(db, viewer.userId, owner.businessId, "member.invite"),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const viewerContext = await requireContext(db, viewer.userId, owner.businessId, "business.read");
    expect(viewerContext.role).toBe("viewer");
    expect(viewerContext.businessId).toBe(owner.businessId);

    const outsider = await verifiedUser(db, "outsider@example.test");
    await expect(
      requireContext(db, outsider.userId, owner.businessId, "business.read"),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  test("a sales role cannot read the ledger or post to it", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Bravo Retail");
    const sales = await verifiedUser(db, "sales@example.test");
    await addMemberAsOwner(db, owner.ctx, sales.email, "sales");

    await expect(requireContext(db, sales.userId, owner.businessId, "ledger.post")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(requireContext(db, sales.userId, owner.businessId, "ledger.read")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(requireContext(db, sales.userId, owner.businessId, "member.read")).resolves.toMatchObject({
      role: "sales",
    });
  });
});
