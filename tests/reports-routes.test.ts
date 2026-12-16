import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { GET as getDashboard } from "../src/app/api/businesses/[businessId]/dashboard/route";
import { GET as getReports } from "../src/app/api/businesses/[businessId]/reports/route";
import { GET as getReport } from "../src/app/api/businesses/[businessId]/reports/[reportId]/route";
import { GET as getReportExport } from "../src/app/api/businesses/[businessId]/reports/[reportId]/export/route";
import { GET as getDrillDown } from "../src/app/api/businesses/[businessId]/reports/[reportId]/drilldown/route";
import { GET as getViews, POST as postView } from "../src/app/api/businesses/[businessId]/views/route";
import { DELETE as deleteView } from "../src/app/api/businesses/[businessId]/views/[viewId]/route";
import type { InvoiceLineInput } from "../src/domain/invoice";
import { createTransfer, recordAccountOpeningBalance } from "../src/server/accounts";
import { createCreditNote } from "../src/server/credit-notes";
import { recordOpeningBalance, writeOffCustomer } from "../src/server/customer-ledger-actions";
import { setDatabaseForTests } from "../src/server/database";
import { withTenant } from "../src/server/db";
import { createExpense, createExpenseCategory, listExpenseCategories, reverseExpense } from "../src/server/expenses";
import { createDraft, finalizeInvoice } from "../src/server/invoices";
import { postEntry } from "../src/server/ledger";
import { createPayment, listPaymentMethods } from "../src/server/payments";
import { reportHeaderRow, reportTotalsRow } from "../src/server/report-export";
import { pdfDrawnText, workbookRowsFor } from "../src/server/reports/reconciliation-c2";
import { addMemberAsOwner, accountByCode, accountsFor, verifiedUser } from "./support/fixtures";
import { freshDatabase } from "./support/db";
import { requireContext } from "../src/server/businesses";
import { cookieFor, ownerForRoute, routeRequest } from "./support/routes";

setDefaultTimeout(180_000);

afterEach(() => {
  setDatabaseForTests(null);
});

function line(unitPriceMinor: number, taxRateBp = 500, quantity = "1", productId?: string): InvoiceLineInput {
  return {
    quantity,
    unitPriceMinor: BigInt(unitPriceMinor),
    taxRateBp,
    taxName: taxRateBp ? "VAT" : "",
    ...(productId ? { productId } : {}),
  };
}

async function seedBusiness(db: Awaited<ReturnType<typeof freshDatabase>>["db"], owner: { ctx: import("../src/server/rbac").PermissionContext; businessId: string }) {
  const ctx = owner.ctx;
  const accounts = await accountsFor(db, ctx);
  const cash = accountByCode(accounts, "1000");
  const bank = accountByCode(accounts, "1010");
  const taxAccount = accountByCode(accounts, "2100");
  const general = (await listExpenseCategories(db, ctx))[0]!;
  const utilities = await createExpenseCategory(db, ctx, { name: "Utilities" });
  const customerRows = await withTenant(db, ctx, (tx) =>
    tx.query<{ id: string }>(
      `insert into customers (business_id, name, phone, email) values ($1, 'Route Customer', '', '') returning id`,
      [owner.businessId],
    ),
  );
  const customerId = customerRows[0]!.id;
  const productRows = await withTenant(db, ctx, (tx) =>
    tx.query<{ id: string }>(
      `insert into products (business_id, name, sku, price_minor, cost_minor)
       values ($1, 'Route Widget', 'R-1', 10000, 6000) returning id`,
      [owner.businessId],
    ),
  );
  const productId = productRows[0]!.id;

  await recordAccountOpeningBalance(db, ctx, cash, { amountMinor: 100000n, asOfDate: "2026-06-01" });
  await recordAccountOpeningBalance(db, ctx, bank, { amountMinor: 50000n, asOfDate: "2026-06-01" });
  await createTransfer(db, ctx, {
    fromAccountId: cash,
    toAccountId: bank,
    amountMinor: 10000n,
    transferredOn: "2026-06-08",
  });

  // May invoice due 1 June, partly paid: still open and overdue on 30 June.
  const mayDraft = await createDraft(db, ctx, {
    customerId,
    issueDate: "2026-05-25",
    dueDate: "2026-06-01",
    lines: [line(10000, 500)],
  });
  const mayInvoice = await finalizeInvoice(db, ctx, mayDraft.id);
  const methods = await listPaymentMethods(db, ctx);
  await createPayment(db, ctx, {
    methodId: methods[0]!.id,
    amountMinor: 5000n,
    customerId,
    paidOn: "2026-06-15",
    allocations: [{ invoiceId: mayInvoice.id, amountMinor: 5000n }],
  });

  // June invoice with a costed product line and a service line; one unit credited.
  const juneDraft = await createDraft(db, ctx, {
    customerId,
    issueDate: "2026-06-05",
    dueDate: "2026-06-20",
    lines: [line(10000, 500, "2", productId), line(5000, 500, "1")],
  });
  const juneInvoice = await finalizeInvoice(db, ctx, juneDraft.id);
  await createCreditNote(db, ctx, {
    invoiceId: juneInvoice.id,
    issueDate: "2026-06-10",
    reason: "Returned one unit",
    lines: [line(10000, 500, "1", productId)],
  });

  // Customer opening balance and a write-off, to prove the ageing drill-down agrees.
  await recordOpeningBalance(db, ctx, customerId, {
    amountMinor: 3000n,
    asOfDate: "2026-04-01",
    reason: "Notebook",
  });
  await writeOffCustomer(db, ctx, customerId, {
    amountMinor: 500n,
    writtenOffOn: "2026-06-14",
    reason: "Small uncollectable part",
  });

  await createExpense(db, ctx, {
    categoryId: general.id,
    amountMinor: 5250n,
    taxRateBp: 500,
    taxRecoverable: true,
    spentOn: "2026-06-05",
    payee: "Supplier A",
    accountId: cash,
  });
  await createExpense(db, ctx, {
    categoryId: general.id,
    amountMinor: 2100n,
    taxRateBp: 500,
    taxRecoverable: false,
    spentOn: "2026-06-06",
    payee: "Supplier B",
    accountId: cash,
  });
  await createExpense(db, ctx, {
    categoryId: utilities.id,
    amountMinor: 4200n,
    spentOn: "2026-06-07",
    payee: "Electricity",
    accountId: bank,
  });
  const wrong = await createExpense(db, ctx, {
    categoryId: utilities.id,
    amountMinor: 2100n,
    spentOn: "2026-06-08",
    payee: "Wrong",
    accountId: bank,
  });
  await reverseExpense(db, ctx, wrong.id, { reversedOn: "2026-06-09", reason: "Duplicate" });
  await postEntry(db, ctx, {
    entryDate: "2026-06-12",
    memo: "Tax adjustment",
    lines: [
      { accountId: cash, debitMinor: 300n, creditMinor: 0n },
      { accountId: taxAccount, debitMinor: 0n, creditMinor: 300n },
    ],
  });
}

const REPORT_IDS = [
  "sales_summary",
  "receivables_ageing",
  "profit_loss",
  "expense_summary",
  "tax_summary",
  "account_balances",
  "overdue_invoices",
] as const;

describe("report and dashboard API routes", () => {
  test("a sales role sees sales reports only, and a viewer cannot export", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerForRoute(db, "Route Permissions Co");
    setDatabaseForTests(db);
    const params = Promise.resolve({ businessId: owner.businessId });

    const salesUser = await verifiedUser(db, "routessales@example.test");
    await addMemberAsOwner(db, owner.ctx, salesUser.email, "sales");
    const salesCookie = await cookieFor(db, salesUser.email);
    const salesList = await getReports(routeRequest(`/api/businesses/${owner.businessId}/reports`, salesCookie), { params });
    expect(salesList.status).toBe(200);
    const salesBody = (await salesList.json()) as { reports: { id: string; canExport: boolean }[] };
    expect(salesBody.reports.map((report) => report.id)).toEqual([
      "sales_summary",
      "receivables_ageing",
      "overdue_invoices",
    ]);

    const denied = await getReport(routeRequest(`/api/businesses/${owner.businessId}/reports/profit_loss`, salesCookie), {
      params: Promise.resolve({ businessId: owner.businessId, reportId: "profit_loss" }),
    });
    expect(denied.status).toBe(403);

    const allowed = await getReport(routeRequest(`/api/businesses/${owner.businessId}/reports/sales_summary`, salesCookie), {
      params: Promise.resolve({ businessId: owner.businessId, reportId: "sales_summary" }),
    });
    expect(allowed.status).toBe(200);

    const viewer = await verifiedUser(db, "routeviewer@example.test");
    await addMemberAsOwner(db, owner.ctx, viewer.email, "viewer");
    const viewerCookie = await cookieFor(db, viewer.email);
    const viewerScreen = await getReport(
      routeRequest(`/api/businesses/${owner.businessId}/reports/sales_summary`, viewerCookie),
      { params: Promise.resolve({ businessId: owner.businessId, reportId: "sales_summary" }) },
    );
    expect(viewerScreen.status).toBe(200);
    expect(((await viewerScreen.json()) as { canExport: boolean }).canExport).toBe(false);
    const viewerExport = await getReportExport(
      routeRequest(`/api/businesses/${owner.businessId}/reports/sales_summary/export?format=xlsx`, viewerCookie),
      { params: Promise.resolve({ businessId: owner.businessId, reportId: "sales_summary" }) },
    );
    expect(viewerExport.status).toBe(403);

    const unknown = await getReport(routeRequest(`/api/businesses/${owner.businessId}/reports/not_a_report`, owner.cookie), {
      params: Promise.resolve({ businessId: owner.businessId, reportId: "not_a_report" }),
    });
    expect(unknown.status).toBe(400);
  });

  test("every report screen result equals its Excel and PDF export through the real route, and exports are audited", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerForRoute(db, "Route Export Co");
    await seedBusiness(db, owner);
    setDatabaseForTests(db);
    const query = "preset=custom&from=2026-06-01&to=2026-06-30";
    const before = await withTenant(db, owner.ctx, (tx) =>
      tx.query<{ count: string }>(`select count(*)::text as count from audit_log where action = 'report.export'`),
    );
    expect(before[0]!.count).toBe("0");

    for (const reportId of REPORT_IDS) {
      const params = Promise.resolve({ businessId: owner.businessId, reportId });
      const screenResponse = await getReport(
        routeRequest(`/api/businesses/${owner.businessId}/reports/${reportId}?${query}`, owner.cookie),
        { params },
      );
      expect(screenResponse.status).toBe(200);
      const body = (await screenResponse.json()) as {
        report: import("../src/server/reports/runner").ReportResult;
        canExport: boolean;
        filterOptions: { key: string }[];
        drillDown: boolean;
      };
      expect(body.canExport).toBe(true);
      expect(Array.isArray(body.filterOptions)).toBe(true);
      const screen = body.report;
      expect(screen.rows.length).toBeGreaterThan(0);

      for (const format of ["xlsx", "pdf"] as const) {
        const exportResponse = await getReportExport(
          routeRequest(`/api/businesses/${owner.businessId}/reports/${reportId}/export?format=${format}&${query}`, owner.cookie),
          { params },
        );
        expect(exportResponse.status).toBe(200);
        expect(exportResponse.headers.get("content-disposition")).toContain(
          `${reportId.replace(/_/g, "-")}-2026-06-01-to-2026-06-30.${format}`,
        );
        const bytes = new Uint8Array(await exportResponse.arrayBuffer());
        if (format === "xlsx") {
          const rows = workbookRowsFor(bytes);
          const header = reportHeaderRow(screen);
          expect(rows[header]).toEqual(screen.columns.map((column) => column.label));
          screen.rows.forEach((row, rowIndex) => {
            row.forEach((cell, columnIndex) => {
              expect(rows[header + 1 + rowIndex]?.[columnIndex]).toBe(cell.numeric ?? cell.text);
            });
          });
          screen.totals.forEach((cell, columnIndex) => {
            expect(rows[reportTotalsRow(screen)]?.[columnIndex]).toBe(cell.numeric ?? cell.text);
          });
        } else {
          expect(Buffer.from(bytes).toString("latin1").startsWith("%PDF-")).toBe(true);
          const text = pdfDrawnText(bytes);
          expect(text).toContain(screen.title);
          expect(text).toContain(screen.businessName);
          for (const row of screen.rows) {
            for (const cell of row) {
              if (cell.text) expect(text).toContain(cell.text);
            }
          }
          for (const cell of screen.totals) {
            if (cell.text) expect(text).toContain(cell.text);
          }
        }
      }
    }

    const audit = await withTenant(db, owner.ctx, (tx) =>
      tx.query<{ action: string; entity: string; entity_id: string | null; after: { reportId: string; format: string } }>(
        `select action, entity, entity_id, after from audit_log where action = 'report.export' order by created_at asc`,
      ),
    );
    expect(audit.length).toBe(14);
    expect(audit.every((row) => row.action === "report.export" && row.entity === "report" && row.entity_id === null)).toBe(true);
    expect(new Set(audit.map((row) => row.after.reportId))).toEqual(new Set(REPORT_IDS));
    expect(audit.filter((row) => row.after.format === "xlsx").length).toBe(7);
    expect(audit.filter((row) => row.after.format === "pdf").length).toBe(7);
    expect(audit[0]!.after).toMatchObject({ format: "xlsx" });
    expect(audit[0]!.after).toHaveProperty("from", "2026-06-01");
    expect(audit[0]!.after).toHaveProperty("to", "2026-06-30");

    const badFormat = await getReportExport(
      routeRequest(`/api/businesses/${owner.businessId}/reports/sales_summary/export?format=csv&${query}`, owner.cookie),
      { params: Promise.resolve({ businessId: owner.businessId, reportId: "sales_summary" }) },
    );
    expect(badFormat.status).toBe(400);
  });

  test("filters, comparison, drill-down and saved report views work through the routes", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerForRoute(db, "Route Drill Co");
    await seedBusiness(db, owner);
    setDatabaseForTests(db);
    const query = "preset=custom&from=2026-06-01&to=2026-06-30";

    // Filters and comparison come back with the screen result.
    const expenseResponse = await getReport(
      routeRequest(`/api/businesses/${owner.businessId}/reports/expense_summary?${query}&tax=non_recoverable&compare=previous`, owner.cookie),
      { params: Promise.resolve({ businessId: owner.businessId, reportId: "expense_summary" }) },
    );
    expect(expenseResponse.status).toBe(200);
    const expenseBody = (await expenseResponse.json()) as {
      report: import("../src/server/reports/runner").ReportResult;
      filterOptions: { key: string; options: { value: string }[] }[];
    };
    expect(expenseBody.filterOptions[0]!.key).toBe("tax");
    expect(expenseBody.report.filters).toEqual([
      { key: "tax", label: "Tax treatment", value: "non_recoverable", display: "Non-recoverable tax only" },
    ]);
    expect(expenseBody.report.comparison).not.toBeNull();
    expect(expenseBody.report.comparison!.period).toEqual({ from: "2026-05-02", to: "2026-05-31" });

    const badFilter = await getReport(
      routeRequest(`/api/businesses/${owner.businessId}/reports/expense_summary?${query}&tax=wrong`, owner.cookie),
      { params: Promise.resolve({ businessId: owner.businessId, reportId: "expense_summary" }) },
    );
    expect(badFilter.status).toBe(400);

    // Sales drill-down: one day returns its invoice and credit note, signed total equals the row.
    const salesScreen = await getReport(
      routeRequest(`/api/businesses/${owner.businessId}/reports/sales_summary?${query}`, owner.cookie),
      { params: Promise.resolve({ businessId: owner.businessId, reportId: "sales_summary" }) },
    );
    const salesBody = (await salesScreen.json()) as { report: import("../src/server/reports/runner").ReportResult };
    const june5 = salesBody.report.rows.find((cells) => cells[0]!.text === "2026-06-05")!;
    const june10 = salesBody.report.rows.find((cells) => cells[0]!.text === "2026-06-10")!;
    const drillPath = (reportId: string, row: string) =>
      `/api/businesses/${owner.businessId}/reports/${reportId}/drilldown?${query}&row=${encodeURIComponent(row)}`;
    const drill = async (reportId: string, row: string) =>
      (await getDrillDown(routeRequest(drillPath(reportId, row), owner.cookie), {
        params: Promise.resolve({ businessId: owner.businessId, reportId }),
      }));

    const june5Response = await drill("sales_summary", "2026-06-05");
    expect(june5Response.status).toBe(200);
    const june5Body = (await june5Response.json()) as {
      drillDown: { documents: { kind: string; number: string; amountMinor: string; href: string | null }[]; totalMinor: string };
    };
    expect(june5Body.drillDown.documents.map((doc) => [doc.kind, doc.amountMinor])).toEqual([["invoice", "26250"]]);
    expect(june5Body.drillDown.documents[0]!.href).toContain("/sales/");
    expect(june5Body.drillDown.totalMinor).toBe("26250");
    // Net after credits is the last column of the sales summary row.
    expect(june5[9]!.numeric).toBe(262.5);

    const june10Response = await drill("sales_summary", "2026-06-10");
    const june10Body = (await june10Response.json()) as {
      drillDown: { documents: { kind: string; amountMinor: string; amountLabel: string }[]; totalMinor: string };
    };
    expect(june10Body.drillDown.documents.map((doc) => [doc.kind, doc.amountMinor])).toEqual([["credit_note", "10500"]]);
    expect(june10Body.drillDown.documents[0]!.amountLabel).toBe("-105.00");
    expect(june10Body.drillDown.totalMinor).toBe("-10500");
    expect(june10[9]!.numeric).toBe(-105);

    // Ageing drill-down: open invoices, opening balance and the write-off allocation
    // add up to the customer's ageing row total.
    const ageingScreen = await getReport(
      routeRequest(`/api/businesses/${owner.businessId}/reports/receivables_ageing?${query}`, owner.cookie),
      { params: Promise.resolve({ businessId: owner.businessId, reportId: "receivables_ageing" }) },
    );
    const ageingBody = (await ageingScreen.json()) as {
      report: import("../src/server/reports/runner").ReportResult;
      drillDown: boolean;
    };
    expect(ageingBody.drillDown).toBe(true);
    const customerRow = ageingBody.report.rows.find((cells) => cells[0]!.text === "Route Customer")!;
    const rowTotalText = customerRow[customerRow.length - 1]!.text;
    const ageingDrill = await drill("receivables_ageing", "Route Customer");
    expect(ageingDrill.status).toBe(200);
    const ageingDrillBody = (await ageingDrill.json()) as {
      drillDown: {
        documents: { kind: string; amountMinor: string; dueDate: string | null }[];
        totalMinor: string;
      };
    };
    expect(ageingDrillBody.drillDown.documents.map((doc) => doc.kind).sort()).toEqual([
      "invoice",
      "invoice",
      "opening_balance",
    ]);
    // 300.00 opening + (157.50 and 50.00 after the 5.00 write-off) = 237.50.
    expect(ageingDrillBody.drillDown.totalMinor).toBe("23750");
    expect(ageingDrillBody.drillDown.totalMinor).toBe(rowTotalText.replace(/[^0-9]/g, ""));

    const notSupported = await drill("profit_loss", "Revenue");
    expect(notSupported.status).toBe(400);

    const missingRow = await drill("sales_summary", "2026-06-01");
    expect(missingRow.status).toBe(400);

    // Saved report filters use the views route with screen=reports.
    const saveResponse = await postView(
      routeRequest(`/api/businesses/${owner.businessId}/views`, owner.cookie, "POST", {
        screen: "reports",
        name: "June P&L compared",
        query: { report: "profit_loss", preset: "custom", from: "2026-06-01", to: "2026-06-30", compare: "previous" },
      }),
      { params: Promise.resolve({ businessId: owner.businessId }) },
    );
    expect(saveResponse.status).toBe(201);
    const saved = (await saveResponse.json()) as { view: { id: string; screen: string; query: Record<string, string> } };
    expect(saved.view.screen).toBe("reports");
    expect(saved.view.query).toMatchObject({ report: "profit_loss", preset: "custom", compare: "previous" });

    const listResponse = await getViews(
      routeRequest(`/api/businesses/${owner.businessId}/views?screen=reports`, owner.cookie),
      { params: Promise.resolve({ businessId: owner.businessId }) },
    );
    expect(listResponse.status).toBe(200);
    const listBody = (await listResponse.json()) as { views: { id: string; name: string }[] };
    expect(listBody.views.map((view) => view.name)).toEqual(["June P&L compared"]);

    const deleteResponse = await deleteView(
      routeRequest(`/api/businesses/${owner.businessId}/views/${saved.view.id}`, owner.cookie, "DELETE"),
      { params: Promise.resolve({ businessId: owner.businessId, viewId: saved.view.id }) },
    );
    expect(deleteResponse.status).toBe(200);
    const listAfter = await getViews(
      routeRequest(`/api/businesses/${owner.businessId}/views?screen=reports`, owner.cookie),
      { params: Promise.resolve({ businessId: owner.businessId }) },
    );
    expect(((await listAfter.json()) as { views: unknown[] }).views).toEqual([]);
  });

  test("a second business cannot read any report, export, drill-down or dashboard of the first", async () => {
    const { db } = await freshDatabase();
    const alpha = await ownerForRoute(db, "Route Alpha Co");
    await seedBusiness(db, alpha);
    const beta = await ownerForRoute(db, "Route Beta Co");
    setDatabaseForTests(db);
    const query = "preset=custom&from=2026-06-01&to=2026-06-30";

    for (const reportId of REPORT_IDS) {
      const params = Promise.resolve({ businessId: alpha.businessId, reportId });
      const screen = await getReport(
        routeRequest(`/api/businesses/${alpha.businessId}/reports/${reportId}?${query}`, beta.cookie),
        { params },
      );
      expect(screen.status).toBe(404);
      const exported = await getReportExport(
        routeRequest(`/api/businesses/${alpha.businessId}/reports/${reportId}/export?format=xlsx&${query}`, beta.cookie),
        { params },
      );
      expect(exported.status).toBe(404);
    }
    const drill = await getDrillDown(
      routeRequest(`/api/businesses/${alpha.businessId}/reports/sales_summary/drilldown?${query}&row=2026-06-05`, beta.cookie),
      { params: Promise.resolve({ businessId: alpha.businessId, reportId: "sales_summary" }) },
    );
    expect(drill.status).toBe(404);
    const dash = await getDashboard(
      routeRequest(`/api/businesses/${alpha.businessId}/dashboard`, beta.cookie),
      { params: Promise.resolve({ businessId: alpha.businessId }) },
    );
    expect(dash.status).toBe(404);

    // Beta's own reports are empty and show none of Alpha's data.
    const betaOwn = await getReport(
      routeRequest(`/api/businesses/${beta.businessId}/reports/profit_loss?${query}`, beta.cookie),
      { params: Promise.resolve({ businessId: beta.businessId, reportId: "profit_loss" }) },
    );
    expect(betaOwn.status).toBe(200);
    const betaBody = (await betaOwn.json()) as {
      report: { rows: { kind: string; text: string }[][]; totals: { text: string }[] };
    };
    // The profit and loss always shows its zero lines, but every money figure is zero.
    expect(
      betaBody.report.rows.every((row) =>
        row.filter((cell) => cell.kind === "money").every((cell) => cell.text === "0.00"),
      ),
    ).toBe(true);
    expect(betaBody.report.rows.some((row) => row.some((cell) => cell.text.includes("Alpha")))).toBe(false);
    const betaList = await getReports(routeRequest(`/api/businesses/${beta.businessId}/reports`, beta.cookie), {
      params: Promise.resolve({ businessId: beta.businessId }),
    });
    expect(betaList.status).toBe(200);
  });

  test("the dashboard route returns the report-built data, empty state and finance visibility", async () => {
    const { db } = await freshDatabase();
    const emptyOwner = await ownerForRoute(db, "Route Empty Dash");
    setDatabaseForTests(db);
    const emptyResponse = await getDashboard(
      routeRequest(`/api/businesses/${emptyOwner.businessId}/dashboard`, emptyOwner.cookie),
      { params: Promise.resolve({ businessId: emptyOwner.businessId }) },
    );
    expect(emptyResponse.status).toBe(200);
    const emptyBody = (await emptyResponse.json()) as { dashboard: { empty: boolean; financeVisible: boolean; cashAndBank: unknown } };
    expect(emptyBody.dashboard.empty).toBe(true);
    expect(emptyBody.dashboard.financeVisible).toBe(true);
    expect(emptyBody.dashboard.cashAndBank).not.toBeNull();

    const salesUser = await verifiedUser(db, "routedashsales@example.test");
    await addMemberAsOwner(db, emptyOwner.ctx, salesUser.email, "sales");
    const salesCtx = await requireContext(db, salesUser.userId, emptyOwner.businessId, "business.read");
    expect(salesCtx.role).toBe("sales");
    const salesCookie = await cookieFor(db, salesUser.email);
    const salesResponse = await getDashboard(
      routeRequest(`/api/businesses/${emptyOwner.businessId}/dashboard`, salesCookie),
      { params: Promise.resolve({ businessId: emptyOwner.businessId }) },
    );
    expect(salesResponse.status).toBe(200);
    const salesBody = (await salesResponse.json()) as {
      dashboard: { financeVisible: boolean; cashAndBank: unknown; expensesThisMonth: unknown; jobStatus: unknown };
    };
    expect(salesBody.dashboard.financeVisible).toBe(false);
    expect(salesBody.dashboard.cashAndBank).toBeNull();
    expect(salesBody.dashboard.expensesThisMonth).toBeNull();
    expect(salesBody.dashboard.jobStatus).toBeNull();
  });
});
