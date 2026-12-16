import { describe, expect, setDefaultTimeout, test } from "bun:test";
import type { InvoiceLineInput } from "../src/domain/invoice";
import { recordAccountOpeningBalance } from "../src/server/accounts";
import { createCreditNote } from "../src/server/credit-notes";
import { withTenant } from "../src/server/db";
import { createExpense, createExpenseCategory, listExpenseCategories } from "../src/server/expenses";
import { createTemplate } from "../src/server/expense-recurring";
import { createDraft, finalizeInvoice } from "../src/server/invoices";
import { addMemberAsOwner, accountByCode, accountsFor, ownerWithBusiness, verifiedUser } from "./support/fixtures";
import { freshDatabase } from "./support/db";
import { requireContext } from "../src/server/businesses";
import { dashboardReport } from "../src/server/reports/dashboard";
import { accountBalancesReport } from "../src/server/reports/account-balances";
import { expenseSummaryReport } from "../src/server/reports/expense-summary";
import { overdueInvoicesReport } from "../src/server/reports/overdue-invoices";
import { receivablesAgeingReport } from "../src/server/reports/receivables-ageing";
import { runReport } from "../src/server/reports/runner";
import { salesSummaryReport } from "../src/server/reports/sales-summary";

setDefaultTimeout(120_000);

function line(unitPriceMinor: number, taxRateBp = 500): InvoiceLineInput {
  return { quantity: "1", unitPriceMinor: BigInt(unitPriceMinor), taxRateBp, taxName: taxRateBp ? "VAT" : "" };
}

const NOW = new Date("2026-06-15T10:00:00Z");

describe("the dashboard", () => {
  test("a new business shows zero numbers and empty-state flags", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Empty Dashboard Co");
    const data = await dashboardReport(db, owner.ctx, NOW);

    expect(data.empty).toBe(true);
    expect(data.financeVisible).toBe(true);
    expect(data.today).toBe("2026-06-15");
    expect(data.salesToday).toMatchObject({ invoices: 0, netAfterCreditsMinor: "0", netAfterCreditsLabel: "0.00" });
    expect(data.salesThisMonth).toMatchObject({ invoices: 0, netAfterCreditsMinor: "0" });
    expect(data.receivables).toMatchObject({ totalMinor: "0", overdueMinor: "0" });
    expect(data.cashAndBank).toEqual({ totalMinor: "0", totalLabel: "0.00", accounts: [] });
    expect(data.expensesThisMonth?.totalMinor).toBe("0");
    expect(data.overdueInvoices).toEqual({ count: 0, totalMinor: "0", totalLabel: "0.00" });
    expect(data.jobStatus).toEqual({ failed: 0, due: 0, message: "Recurring expenses are up to date." });
  });

  test("every number equals the same report function, including a job warning", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Live Dashboard Co");
    const ctx = owner.ctx;
    const accounts = await accountsFor(db, ctx);
    const cash = accountByCode(accounts, "1000");
    const general = (await listExpenseCategories(db, ctx))[0]!;
    const utilities = await createExpenseCategory(db, ctx, { name: "Utilities" });
    const customerRows = await withTenant(db, ctx, (tx) =>
      tx.query<{ id: string }>(
        `insert into customers (business_id, name, phone, email) values ($1, 'Dash Customer', '', '') returning id`,
        [owner.businessId],
      ),
    );
    const customerId = customerRows[0]!.id;

    // Opening cash 1,000.00.
    await recordAccountOpeningBalance(db, ctx, cash, { amountMinor: 100000n, asOfDate: "2026-06-01" });
    // Sale today 105.00 and a credit note today 10.50.
    const todayDraft = await createDraft(db, ctx, { customerId, issueDate: "2026-06-15", lines: [line(10000)] });
    const todayInvoice = await finalizeInvoice(db, ctx, todayDraft.id);
    await createCreditNote(db, ctx, {
      invoiceId: todayInvoice.id,
      issueDate: "2026-06-15",
      reason: "Adjustment",
      lines: [line(1000)],
    });
    // Sale earlier this month, 210.00.
    const monthDraft = await createDraft(db, ctx, { customerId, issueDate: "2026-06-02", lines: [line(20000)] });
    await finalizeInvoice(db, ctx, monthDraft.id);
    // An overdue invoice from May, 315.00, still open.
    const overdueDraft = await createDraft(db, ctx, {
      customerId,
      issueDate: "2026-05-01",
      dueDate: "2026-05-15",
      lines: [line(30000)],
    });
    await finalizeInvoice(db, ctx, overdueDraft.id);
    // Expense this month 52.50 paid from cash.
    await createExpense(db, ctx, {
      categoryId: general.id,
      amountMinor: 5250n,
      taxRateBp: 500,
      spentOn: "2026-06-05",
      payee: "Supplier",
      accountId: cash,
    });
    // Recurring templates: one due today, one marked failed.
    const dueTemplate = await createTemplate(db, ctx, {
      categoryId: utilities.id,
      amountMinor: 4200n,
      frequency: "monthly",
      startsOn: "2026-06-15",
      accountId: cash,
    });
    const failedTemplate = await createTemplate(db, ctx, {
      categoryId: utilities.id,
      amountMinor: 9900n,
      frequency: "monthly",
      startsOn: "2026-06-01",
      accountId: cash,
    });
    await withTenant(db, ctx, (tx) =>
      tx.query(`update expense_templates set failure_count = 1, last_error = 'Account missing' where business_id = $1 and id = $2`, [
        owner.businessId,
        failedTemplate.id,
      ]),
    );

    const data = await dashboardReport(db, ctx, NOW);

    // Direct report runs with the same instant.
    const todayReport = await runReport(db, ctx, salesSummaryReport, { preset: "today", now: NOW });
    const monthReport = await runReport(db, ctx, salesSummaryReport, { preset: "this_month", now: NOW });
    const ageingReport = await runReport(db, ctx, receivablesAgeingReport, {
      preset: "custom",
      from: "2026-06-15",
      to: "2026-06-15",
      now: NOW,
    });
    const balancesReport = await runReport(db, ctx, accountBalancesReport, {
      preset: "custom",
      from: "2026-06-01",
      to: "2026-06-15",
      filters: { side: "balance_sheet" },
      now: NOW,
    });
    const expenseReport = await runReport(db, ctx, expenseSummaryReport, { preset: "this_month", now: NOW });
    const overdueReport = await runReport(db, ctx, overdueInvoicesReport, {
      preset: "custom",
      from: "2026-06-15",
      to: "2026-06-15",
      now: NOW,
    });

    const total = (result: Awaited<ReturnType<typeof runReport>>, key: string) =>
      result.totals[result.columns.findIndex((column) => column.key === key)]!.text;

    expect(data.empty).toBe(false);
    expect(data.today).toBe("2026-06-15");
    // Today: gross 105.00 minus credit note 10.50 = 94.50.
    expect(data.salesToday.netAfterCreditsMinor).toBe("9450");
    expect(data.salesToday.netAfterCreditsMinor).toBe(
      total(todayReport, "netAfterCredits").replace(/,/g, "").replace(".", ""),
    );
    expect(data.salesToday.invoices).toBe(1);
    // Month: gross 315.00 minus credit note 10.50 = 304.50.
    expect(data.salesThisMonth.netAfterCreditsMinor).toBe("30450");
    expect(data.salesThisMonth.invoices).toBe(2);
    expect(data.salesThisMonth.netAfterCreditsMinor).toBe(
      total(monthReport, "netAfterCredits").replace(/,/g, "").replace(".", ""),
    );

    // Receivables: 105.00 - 10.50 + 210.00 + 315.00 = 619.50. The May invoice
    // (due 15 May) and the June invoice with no due date (so due 2 June) are
    // both past due: 315.00 + 210.00 = 525.00.
    expect(data.receivables.totalMinor).toBe("61950");
    expect(data.receivables.totalMinor).toBe(total(ageingReport, "total").replace(/,/g, "").replace(".", ""));
    expect(data.receivables.overdueMinor).toBe("52500");
    // Overdue invoice list has two invoices (525.00), and the past-due ageing
    // buckets agree when there are no opening balances or write-offs.
    expect(data.overdueInvoices).toEqual({ count: 2, totalMinor: "52500", totalLabel: "525.00" });
    expect(data.overdueInvoices.totalMinor).toBe(total(overdueReport, "open").replace(/,/g, "").replace(".", ""));
    const pastDue =
      BigInt(total(ageingReport, "days1to30").replace(/[^0-9-]/g, "")) +
      BigInt(total(ageingReport, "days31to60").replace(/[^0-9-]/g, "")) +
      BigInt(total(ageingReport, "days61to90").replace(/[^0-9-]/g, "")) +
      BigInt(total(ageingReport, "over90").replace(/[^0-9-]/g, ""));
    expect(data.receivables.overdueMinor).toBe(pastDue.toString());

    // Cash: 1,000.00 - 52.50 = 947.50.
    expect(data.cashAndBank?.totalMinor).toBe("94750");
    const balanceRow = balancesReport.rows.find((row) => row[0]!.text === "1000")!;
    expect(data.cashAndBank?.accounts).toEqual([
      { code: "1000", name: "Cash", balanceMinor: "94750", balanceLabel: "947.50" },
    ]);
    expect(balanceRow[4]!.text).toBe("947.50");

    // Expenses this month: 52.50 total paid.
    expect(data.expensesThisMonth?.totalMinor).toBe("5250");
    expect(data.expensesThisMonth?.totalMinor).toBe(total(expenseReport, "total").replace(/,/g, "").replace(".", ""));

    // Job warning: one failed and two due (the failed template is also due).
    expect(data.jobStatus?.failed).toBe(1);
    expect(data.jobStatus?.due).toBe(2);
    expect(data.jobStatus?.message).toContain("failed");
    expect(data.jobStatus?.message).toContain("due to run");
    expect(dueTemplate.nextRunOn).toBe("2026-06-15");
  });

  test("a cashier-type sales role sees sales and receivables but not cash, expenses or profit", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Restricted Dashboard Co");
    const salesUser = await verifiedUser(db, "dashsales@example.test");
    await addMemberAsOwner(db, owner.ctx, salesUser.email, "sales");
    const salesCtx = await requireContext(db, salesUser.userId, owner.businessId, "business.read");

    const salesView = await dashboardReport(db, salesCtx, NOW);
    expect(salesView.financeVisible).toBe(false);
    expect(salesView.cashAndBank).toBeNull();
    expect(salesView.expensesThisMonth).toBeNull();
    expect(salesView.jobStatus).toBeNull();
    expect(salesView.restrictedNote).toContain("finance access");
    expect(salesView.salesToday.invoices).toBe(0);
  });
});
