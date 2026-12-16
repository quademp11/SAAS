import { describe, expect, setDefaultTimeout, test } from "bun:test";
import type { InvoiceLineInput } from "../src/domain/invoice";
import { createTransfer, recordAccountOpeningBalance } from "../src/server/accounts";
import { createCreditNote } from "../src/server/credit-notes";
import { withTenant } from "../src/server/db";
import { createExpense, createExpenseCategory, listExpenseCategories, reverseExpense } from "../src/server/expenses";
import { createTemplate } from "../src/server/expense-recurring";
import { createDraft, finalizeInvoice } from "../src/server/invoices";
import { postEntry } from "../src/server/ledger";
import { createPayment, listPaymentMethods } from "../src/server/payments";
import { defineReport, type ReportDefinition, type ReportRow } from "../src/server/reports/definition";
import {
  assertAccountBalancesReconcile,
  assertDashboardReconciles,
  assertProfitLossReconciles,
  assertReportExportReconciles,
  assertTaxSummaryReconciles,
  assertTrialBalanceZero,
  reconcileReportExport,
} from "../src/server/reports/reconciliation-c2";
import { accountBalancesReport } from "../src/server/reports/account-balances";
import { expenseSummaryReport } from "../src/server/reports/expense-summary";
import { overdueInvoicesReport } from "../src/server/reports/overdue-invoices";
import { profitLossReport } from "../src/server/reports/profit-loss";
import { receivablesAgeingReport } from "../src/server/reports/receivables-ageing";
import { salesSummaryReport } from "../src/server/reports/sales-summary";
import { taxSummaryReport } from "../src/server/reports/tax-summary";
import { freshDatabase } from "./support/db";
import { accountByCode, accountsFor, ownerWithBusiness } from "./support/fixtures";

setDefaultTimeout(180_000);

function line(unitPriceMinor: number, taxRateBp = 500, quantity = "1", productId?: string): InvoiceLineInput {
  return {
    quantity,
    unitPriceMinor: BigInt(unitPriceMinor),
    taxRateBp,
    taxName: taxRateBp ? "VAT" : "",
    ...(productId ? { productId } : {}),
  };
}

describe("C2 report reconciliations", () => {
  test("a mixed month reconciles: P&L, tax, balances, trial balance, dashboard and every export", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "C2 Recon Co");
    const ctx = owner.ctx;
    const accounts = await accountsFor(db, ctx);
    const cash = accountByCode(accounts, "1000");
    const bank = accountByCode(accounts, "1010");
    const taxAccount = accountByCode(accounts, "2100");
    const operating = accountByCode(accounts, "6000");
    const general = (await listExpenseCategories(db, ctx))[0]!;
    const utilities = await createExpenseCategory(db, ctx, { name: "Utilities" });
    const customerRows = await withTenant(db, ctx, (tx) =>
      tx.query<{ id: string }>(
        `insert into customers (business_id, name, phone, email) values ($1, 'C2 Customer', '', '') returning id`,
        [owner.businessId],
      ),
    );
    const customerId = customerRows[0]!.id;
    const productRows = await withTenant(db, ctx, (tx) =>
      tx.query<{ id: string }>(
        `insert into products (business_id, name, sku, price_minor, cost_minor)
         values ($1, 'C2 Widget', 'C2-1', 10000, 6000) returning id`,
        [owner.businessId],
      ),
    );
    const productId = productRows[0]!.id;

    // Money accounts: opening balances, a transfer and a payment.
    await recordAccountOpeningBalance(db, ctx, cash, { amountMinor: 100000n, asOfDate: "2026-06-01" });
    await recordAccountOpeningBalance(db, ctx, bank, { amountMinor: 50000n, asOfDate: "2026-06-01" });
    await createTransfer(db, ctx, {
      fromAccountId: cash,
      toAccountId: bank,
      amountMinor: 10000n,
      transferredOn: "2026-06-08",
    });

    // May invoice, due 1 June, paid 50.00 in June: overdue and receivable, not June revenue.
    const mayDraft = await createDraft(db, ctx, {
      customerId,
      issueDate: "2026-05-25",
      dueDate: "2026-06-01",
      lines: [line(10000, 500, "2", productId)],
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

    // June invoice: two costed units plus a service line; one costed unit is credited.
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

    // Expenses: recoverable, non-recoverable, and a reversed utility bill.
    await createExpense(db, ctx, {
      categoryId: general.id,
      amountMinor: 5250n,
      taxRateBp: 500,
      taxRecoverable: true,
      spentOn: "2026-06-05",
      payee: "Recoverable supplier",
      accountId: cash,
    });
    await createExpense(db, ctx, {
      categoryId: general.id,
      amountMinor: 2100n,
      taxRateBp: 500,
      taxRecoverable: false,
      spentOn: "2026-06-06",
      payee: "Non-recoverable supplier",
      accountId: cash,
    });
    await createExpense(db, ctx, {
      categoryId: utilities.id,
      amountMinor: 4200n,
      spentOn: "2026-06-07",
      payee: "Electricity",
      accountId: bank,
    });
    const wrongBill = await createExpense(db, ctx, {
      categoryId: utilities.id,
      amountMinor: 2100n,
      spentOn: "2026-06-08",
      payee: "Wrong bill",
      accountId: bank,
    });
    await reverseExpense(db, ctx, wrongBill.id, { reversedOn: "2026-06-09", reason: "Duplicate" });

    // Manual journals: a category-less expense and another movement on tax payable.
    await postEntry(db, ctx, {
      entryDate: "2026-06-11",
      memo: "Manual operating expense",
      lines: [
        { accountId: operating, debitMinor: 2000n, creditMinor: 0n },
        { accountId: cash, debitMinor: 0n, creditMinor: 2000n },
      ],
    });
    await postEntry(db, ctx, {
      entryDate: "2026-06-12",
      memo: "Tax adjustment",
      lines: [
        { accountId: cash, debitMinor: 300n, creditMinor: 0n },
        { accountId: taxAccount, debitMinor: 0n, creditMinor: 300n },
      ],
    });

    // A July sale gives the dashboard a non-zero "today" (1 July in Dubai).
    const julyDraft = await createDraft(db, ctx, {
      customerId,
      issueDate: "2026-07-01",
      dueDate: "2026-07-15",
      lines: [line(1000, 0, "1")],
    });
    await finalizeInvoice(db, ctx, julyDraft.id);

    // Recurring templates: both due on 1 July, one marked as failed.
    await createTemplate(db, ctx, {
      categoryId: utilities.id,
      amountMinor: 4200n,
      frequency: "monthly",
      startsOn: "2026-06-30",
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

    const options = {
      preset: "custom" as const,
      from: "2026-06-01",
      to: "2026-06-30",
      now: new Date("2026-07-01T10:00:00Z"),
    };

    const pl = await assertProfitLossReconciles(db, ctx, options);
    expect(pl.problems).toEqual([]);
    expect(pl.reportRevenueMinor).toBe(pl.journalRevenueMinor);
    expect(pl.reportCostMinor).toBe(pl.journalCostMinor);
    expect(pl.reportCostMinor).toBe("6000");
    expect(pl.reportExpensesMinor).toBe(pl.journalExpensesMinor);
    expect(pl.reportNetProfitMinor).toBe(pl.expectedNetProfitMinor);
    // Revenue 250.00 - 100.00 credit = 150.00; cost 60.00; expenses 133.00.
    expect(pl.reportRevenueMinor).toBe("15000");
    expect(pl.reportExpensesMinor).toBe("13300");
    expect(pl.reportNetProfitMinor).toBe("-4300");

    const tax = await assertTaxSummaryReconciles(db, ctx, options);
    expect(tax.problems).toEqual([]);
    // Output (12.50 - 5.00) = 7.50; input 2.50; other 3.00; net 8.00; non-recoverable 1.00.
    // The period-end tax balance also carries the 10.00 output tax from the May invoice.
    expect(tax.reportOutputMinor).toBe("750");
    expect(tax.reportInputMinor).toBe("250");
    expect(tax.reportOtherMinor).toBe("300");
    expect(tax.reportNetMinor).toBe("800");
    expect(tax.reportBalanceMinor).toBe("1800");
    expect(tax.reportNonRecoverableMinor).toBe("100");

    const balances = await assertAccountBalancesReconcile(db, ctx, options);
    expect(balances.problems).toEqual([]);
    expect(balances.accountsChecked).toBeGreaterThan(5);

    const trial = await assertTrialBalanceZero(db, ctx, options);
    expect(trial.problems).toEqual([]);
    expect(trial.debitMinor).toBe(trial.creditMinor);
    expect(trial.differenceMinor).toBe("0");
    expect(trial.unbalancedEntries).toBe(0);

    const dashboard = await assertDashboardReconciles(db, ctx, options.now);
    expect(dashboard.problems).toEqual([]);
    expect(dashboard.today).toBe("2026-07-01");

    // Every report's Excel and PDF exports equal the screen result.
    async function checkExports<Row extends ReportRow>(definition: ReportDefinition<Row>) {
      for (const format of ["xlsx", "pdf"] as const) {
        const checked = await assertReportExportReconciles(db, ctx, definition, options, format);
        expect(checked.reportId).toBe(definition.id);
        expect(checked.problems).toEqual([]);
      }
    }
    await checkExports(salesSummaryReport);
    await checkExports(receivablesAgeingReport);
    await checkExports(profitLossReport);
    await checkExports(expenseSummaryReport);
    await checkExports(taxSummaryReport);
    await checkExports(accountBalancesReport);
    await checkExports(overdueInvoicesReport);
  });

  test("an export mismatch is reported, so the assertion fails the build", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Export Mismatch Co");
    let calls = 0;
    const drifting = defineReport<{ day: string; net: string }>({
      id: "sales_summary",
      title: "Drifting report",
      description: "Returns a different value on every run, to prove the export check notices.",
      permission: "business.read",
      filters: [],
      columns: [
        { key: "day", label: "Date", kind: "date" },
        { key: "net", label: "Net sales", kind: "money" },
      ],
      totals: ["net"],
      run: async ({ period }) => {
        calls += 1;
        return { rows: [{ day: period.from, net: calls % 2 === 1 ? "100" : "200" }] };
      },
    });
    const options = {
      preset: "custom" as const,
      from: "2026-06-01",
      to: "2026-06-30",
      now: new Date("2026-07-01T10:00:00Z"),
    };
    const result = await reconcileReportExport(db, owner.ctx, drifting, options, "xlsx");
    expect(result.problems.length).toBeGreaterThan(0);
    expect(result.problems.join(" ")).toContain("different result from the screen");
    await expect(assertReportExportReconciles(db, owner.ctx, drifting, options, "xlsx")).rejects.toThrow(
      "does not equal the screen",
    );
  });
});
