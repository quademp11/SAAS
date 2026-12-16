import { describe, expect, setDefaultTimeout, test } from "bun:test";
import type { InvoiceLineInput } from "../src/domain/invoice";
import { createCreditNote } from "../src/server/credit-notes";
import { withTenant } from "../src/server/db";
import { createExpense, listExpenseCategories } from "../src/server/expenses";
import { createDraft, finalizeInvoice } from "../src/server/invoices";
import { postEntry } from "../src/server/ledger";
import { runReport, type ReportResult } from "../src/server/reports/runner";
import { taxSummaryReport } from "../src/server/reports/tax-summary";
import { freshDatabase } from "./support/db";
import { accountByCode, accountsFor, ownerWithBusiness } from "./support/fixtures";

setDefaultTimeout(120_000);

function line(unitPriceMinor: number, taxRateBp = 500): InvoiceLineInput {
  return { quantity: "1", unitPriceMinor: BigInt(unitPriceMinor), taxRateBp, taxName: taxRateBp ? "VAT" : "" };
}

function row(result: ReportResult, line: string): string[] {
  return result.rows.find((cells) => cells[0]!.text === line)!.map((cell) => cell.text);
}

describe("the tax summary report", () => {
  test("splits output, recoverable and non-recoverable tax and equals the tax account", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Tax Summary Co");
    const ctx = owner.ctx;
    const accounts = await accountsFor(db, ctx);
    const cash = accountByCode(accounts, "1000");
    const taxAccount = accountByCode(accounts, "2100");
    const categories = await listExpenseCategories(db, ctx);
    const general = categories[0]!;
    const customerRows = await withTenant(db, ctx, (tx) =>
      tx.query<{ id: string }>(
        `insert into customers (business_id, name, phone, email) values ($1, 'Tax Customer', '', '') returning id`,
        [owner.businessId],
      ),
    );
    const customerId = customerRows[0]!.id;

    // Sale 105.00 (5.00 output tax) and credit note 21.00 (1.00 output tax back) -> output 4.00.
    const draft = await createDraft(db, ctx, { customerId, issueDate: "2026-06-03", lines: [line(10000)] });
    const invoice = await finalizeInvoice(db, ctx, draft.id);
    await createCreditNote(db, ctx, {
      invoiceId: invoice.id,
      issueDate: "2026-06-04",
      reason: "Price adjustment",
      lines: [line(2000)],
    });

    // Recoverable purchase tax 5.00, non-recoverable purchase tax 1.00.
    await createExpense(db, ctx, {
      categoryId: general.id,
      amountMinor: 10500n,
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

    // A manual journal credit to tax payable of 3.00 is shown as other movement.
    await postEntry(db, ctx, {
      entryDate: "2026-06-07",
      memo: "Tax adjustment",
      lines: [
        { accountId: cash, debitMinor: 300n, creditMinor: 0n },
        { accountId: taxAccount, debitMinor: 0n, creditMinor: 300n },
      ],
    });

    const result = await runReport(db, ctx, taxSummaryReport, {
      preset: "custom",
      from: "2026-06-01",
      to: "2026-06-30",
      now: new Date("2026-07-05T10:00:00Z"),
    });

    expect(row(result, "Output tax collected")).toEqual([
      "Output tax collected",
      "4.00",
      "Tax payable",
      "Tax charged on invoices less credit notes in the period",
    ]);
    expect(row(result, "Recoverable input tax").slice(0, 3)).toEqual(["Recoverable input tax", "5.00", "Tax payable"]);
    expect(row(result, "Other tax account movements").slice(0, 3)).toEqual([
      "Other tax account movements",
      "3.00",
      "Tax payable",
    ]);
    expect(row(result, "Net tax payable for the period").slice(0, 3)).toEqual([
      "Net tax payable for the period",
      "2.00",
      "Net",
    ]);
    expect(row(result, "Tax account balance at period end").slice(0, 3)).toEqual([
      "Tax account balance at period end",
      "2.00",
      "Balance",
    ]);
    expect(row(result, "Non-recoverable tax (an expense)").slice(0, 3)).toEqual([
      "Non-recoverable tax (an expense)",
      "1.00",
      "Expense",
    ]);

    const ledger = await withTenant(db, ctx, (tx) =>
      tx.query<{ balance: string }>(
        `select coalesce(sum(l.credit_minor - l.debit_minor), 0)::text as balance
           from journal_lines l
           join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
           join accounts a on a.business_id = l.business_id and a.id = l.account_id
          where l.business_id = $1 and a.id = $2 and e.entry_date <= $3::date`,
        [owner.businessId, taxAccount, result.period.to],
      ),
    );
    expect(ledger[0]!.balance).toBe("200");
  });
});
