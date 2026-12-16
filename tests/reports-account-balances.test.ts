import { describe, expect, setDefaultTimeout, test } from "bun:test";
import type { InvoiceLineInput } from "../src/domain/invoice";
import { recordAccountOpeningBalance, createTransfer } from "../src/server/accounts";
import { withTenant } from "../src/server/db";
import { createExpense, listExpenseCategories } from "../src/server/expenses";
import { createDraft, finalizeInvoice } from "../src/server/invoices";
import { accountBalancesReport } from "../src/server/reports/account-balances";
import { runReport, type ReportResult } from "../src/server/reports/runner";
import { freshDatabase } from "./support/db";
import { accountByCode, accountsFor, ownerWithBusiness } from "./support/fixtures";

setDefaultTimeout(120_000);

function line(unitPriceMinor: number): InvoiceLineInput {
  return { quantity: "1", unitPriceMinor: BigInt(unitPriceMinor), taxRateBp: 500, taxName: "VAT" };
}

function row(result: ReportResult, code: string): string[] {
  return result.rows.find((cells) => cells[0]!.text === code)!.map((cell) => cell.text);
}

describe("the account balances overview", () => {
  test("reads each balance and movement from the journal and filters by side", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Balances Co");
    const ctx = owner.ctx;
    const accounts = await accountsFor(db, ctx);
    const cash = accountByCode(accounts, "1000");
    const bank = accountByCode(accounts, "1010");
    const categories = await listExpenseCategories(db, ctx);
    const customerRows = await withTenant(db, ctx, (tx) =>
      tx.query<{ id: string }>(
        `insert into customers (business_id, name, phone, email) values ($1, 'Balance Customer', '', '') returning id`,
        [owner.businessId],
      ),
    );
    const customerId = customerRows[0]!.id;

    // Opening cash 1,000.00 on 1 June.
    await recordAccountOpeningBalance(db, ctx, cash, { amountMinor: 100000n, asOfDate: "2026-06-01" });
    // Sale 105.00 (net 100.00, tax 5.00).
    const draft = await createDraft(db, ctx, { customerId, issueDate: "2026-06-03", lines: [line(10000)] });
    await finalizeInvoice(db, ctx, draft.id);
    // Expense 105.00 (net 100.00, recoverable tax 5.00) paid from cash.
    await createExpense(db, ctx, {
      categoryId: categories[0]!.id,
      amountMinor: 10500n,
      taxRateBp: 500,
      spentOn: "2026-06-05",
      payee: "Supplier",
      accountId: cash,
    });
    // Transfer 200.00 from cash to bank.
    await createTransfer(db, ctx, {
      fromAccountId: cash,
      toAccountId: bank,
      amountMinor: 20000n,
      transferredOn: "2026-06-06",
    });
    // A July expense must not change the 30 June balance.
    await createExpense(db, ctx, {
      categoryId: categories[0]!.id,
      amountMinor: 5000n,
      taxRateBp: 0,
      spentOn: "2026-07-01",
      payee: "July",
      accountId: cash,
    });

    const result = await runReport(db, ctx, accountBalancesReport, {
      preset: "custom",
      from: "2026-06-01",
      to: "2026-06-30",
      now: new Date("2026-07-05T10:00:00Z"),
    });

    expect(result.columns.map((column) => column.key)).toEqual(["code", "account", "type", "movement", "balance"]);
    // Cash: 1,000.00 - 105.00 - 200.00 = 695.00.
    expect(row(result, "1000")).toEqual(["1000", "Cash", "Asset", "695.00", "695.00"]);
    expect(row(result, "1010")).toEqual(["1010", "Bank", "Asset", "200.00", "200.00"]);
    expect(row(result, "1100")).toEqual(["1100", "Accounts receivable", "Asset", "105.00", "105.00"]);
    expect(row(result, "3000")).toEqual(["3000", "Opening balance equity", "Equity", "1,000.00", "1,000.00"]);
    expect(row(result, "4000")).toEqual(["4000", "Sales revenue", "Revenue", "100.00", "100.00"]);
    expect(row(result, "6000")).toEqual(["6000", "Operating expenses", "Expense", "100.00", "100.00"]);
    // Tax account is 5 credit and 5 debit, so it nets to zero and is left out.
    expect(result.rows.some((cells) => cells[0]!.text === "2100")).toBe(false);

    const balanceSheet = await runReport(db, ctx, accountBalancesReport, {
      preset: "custom",
      from: "2026-06-01",
      to: "2026-06-30",
      filters: { side: "balance_sheet" },
      now: new Date("2026-07-05T10:00:00Z"),
    });
    expect(balanceSheet.rows.map((cells) => cells[2]!.text)).toEqual(["Asset", "Asset", "Asset", "Equity"]);
    const profitLoss = await runReport(db, ctx, accountBalancesReport, {
      preset: "custom",
      from: "2026-06-01",
      to: "2026-06-30",
      filters: { side: "profit_loss" },
      now: new Date("2026-07-05T10:00:00Z"),
    });
    expect(profitLoss.rows.map((cells) => cells[0]!.text)).toEqual(["4000", "6000"]);

    // The ledger's trial balance sums to zero and matches every reported balance.
    const trial = await withTenant(db, ctx, (tx) =>
      tx.query<{ signed: string }>(
        `select coalesce(sum(l.debit_minor - l.credit_minor), 0)::text as signed
           from journal_lines l
           join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
          where l.business_id = $1 and e.entry_date <= '2026-06-30'`,
        [owner.businessId],
      ),
    );
    expect(trial[0]!.signed).toBe("0");
  });
});
