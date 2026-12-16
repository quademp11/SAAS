import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { withTenant } from "../src/server/db";
import {
  createExpense,
  createExpenseCategory,
  reverseExpense,
  updateExpenseSettings,
} from "../src/server/expenses";
import { expenseSummaryReport } from "../src/server/reports/expense-summary";
import { runReport } from "../src/server/reports/runner";
import { freshDatabase } from "./support/db";
import { accountByCode, accountsFor, ownerWithBusiness } from "./support/fixtures";

setDefaultTimeout(120_000);

async function setup(name: string) {
  const { db } = await freshDatabase();
  const owner = await ownerWithBusiness(db, name);
  const accounts = await accountsFor(db, owner.ctx);
  const cash = accountByCode(accounts, "1000");
  const general = (await import("../src/server/expenses")).listExpenseCategories;
  const categories = await general(db, owner.ctx);
  return { db, ctx: owner.ctx, businessId: owner.businessId, cash, general: categories[0]! };
}

function cellTexts(result: Awaited<ReturnType<typeof runReport>>): string[][] {
  return result.rows.map((row) => row.map((cell) => cell.text));
}

describe("the expense summary report", () => {
  test("groups posted expenses by category, includes reversals, and keeps pending and other periods out", async () => {
    const { db, ctx, businessId, cash, general } = await setup("Expense Summary Co");
    const utilities = await createExpenseCategory(db, ctx, { name: "Utilities" });

    // General: 105.00 with 5.00 recoverable tax -> net 100.00, tax 5.00.
    await createExpense(db, ctx, {
      categoryId: general.id,
      amountMinor: 10500n,
      taxRateBp: 500,
      spentOn: "2026-06-02",
      payee: "Landlord",
      accountId: cash,
    });
    // Utilities: 42.00 no tax; 21.00 wrong bill reversed the same month.
    await createExpense(db, ctx, {
      categoryId: utilities.id,
      amountMinor: 4200n,
      spentOn: "2026-06-04",
      payee: "Electricity",
      accountId: cash,
    });
    const wrong = await createExpense(db, ctx, {
      categoryId: utilities.id,
      amountMinor: 2100n,
      spentOn: "2026-06-05",
      payee: "Wrong bill",
      accountId: cash,
    });
    await reverseExpense(db, ctx, wrong.id, { reversedOn: "2026-06-06", reason: "Duplicate" });
    // A July expense stays out.
    await createExpense(db, ctx, {
      categoryId: utilities.id,
      amountMinor: 9900n,
      spentOn: "2026-07-01",
      payee: "July bill",
      accountId: cash,
    });
    // Above an approval limit, so it stays pending and is not in the report.
    await updateExpenseSettings(db, ctx, { approvalThresholdMinor: 5000n });
    await createExpense(db, ctx, {
      categoryId: general.id,
      amountMinor: 9000n,
      spentOn: "2026-06-08",
      payee: "Waiting bill",
      accountId: cash,
    });

    const result = await runReport(db, ctx, expenseSummaryReport, {
      preset: "custom",
      from: "2026-06-01",
      to: "2026-06-30",
      now: new Date("2026-07-05T10:00:00Z"),
    });

    expect(cellTexts(result)).toEqual([
      ["General expenses", "1", "100.00", "5.00", "105.00"],
      ["Utilities", "1", "42.00", "0.00", "42.00"],
    ]);
    expect(result.totals.map((cell) => cell.text)).toEqual(["", "2", "142.00", "5.00", "147.00"]);

    // The ledger's expense movement (net of recoverable tax) agrees.
    const ledger = await withTenant(db, ctx, (tx) =>
      tx.query<{ expense: string }>(
        `select coalesce(sum(l.debit_minor - l.credit_minor), 0)::text as expense
           from journal_lines l
           join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
           join accounts a on a.business_id = l.business_id and a.id = l.account_id
          where l.business_id = $1 and a.type = 'expense' and a.code <> '5000'
            and e.entry_date between '2026-06-01' and '2026-06-30'`,
        [businessId],
      ),
    );
    expect(ledger[0]!.expense).toBe("14200");
  });

  test("the tax filter narrows rows and totals to the matching treatment", async () => {
    const { db, ctx, cash, general } = await setup("Expense Filter Co");
    await createExpense(db, ctx, {
      categoryId: general.id,
      amountMinor: 10500n,
      taxRateBp: 500,
      taxRecoverable: true,
      spentOn: "2026-06-02",
      payee: "Recoverable",
      accountId: cash,
    });
    await createExpense(db, ctx, {
      categoryId: general.id,
      amountMinor: 2100n,
      taxRateBp: 500,
      taxRecoverable: false,
      spentOn: "2026-06-03",
      payee: "Not recoverable",
      accountId: cash,
    });

    const options = {
      preset: "custom" as const,
      from: "2026-06-01",
      to: "2026-06-30",
      now: new Date("2026-07-05T10:00:00Z"),
    };
    const recoverable = await runReport(db, ctx, expenseSummaryReport, { ...options, filters: { tax: "recoverable" } });
    expect(cellTexts(recoverable)).toEqual([["General expenses", "1", "100.00", "5.00", "105.00"]]);
    expect(recoverable.totals.map((cell) => cell.text)).toEqual(["", "1", "100.00", "5.00", "105.00"]);

    const nonRecoverable = await runReport(db, ctx, expenseSummaryReport, {
      ...options,
      filters: { tax: "non_recoverable" },
    });
    // 20.00 net, 1.00 non-recoverable tax, 21.00 total paid (the full amount is an expense).
    expect(cellTexts(nonRecoverable)).toEqual([["General expenses", "1", "20.00", "1.00", "21.00"]]);
    expect(nonRecoverable.totals.map((cell) => cell.text)).toEqual(["", "1", "20.00", "1.00", "21.00"]);

    const all = await runReport(db, ctx, expenseSummaryReport, options);
    expect(all.totals.map((cell) => cell.text)).toEqual(["", "2", "120.00", "6.00", "126.00"]);
  });
});
