import { describe, expect, setDefaultTimeout, test } from "bun:test";
import type { InvoiceLineInput } from "../src/domain/invoice";
import { createCreditNote } from "../src/server/credit-notes";
import { withTenant, type Db } from "../src/server/db";
import { createExpense, listExpenseCategories } from "../src/server/expenses";
import { createDraft, finalizeInvoice } from "../src/server/invoices";
import { profitLossReport } from "../src/server/reports/profit-loss";
import { runReport, type ReportResult } from "../src/server/reports/runner";
import type { PermissionContext } from "../src/server/rbac";
import { freshDatabase } from "./support/db";
import { accountByCode, accountsFor, ownerWithBusiness } from "./support/fixtures";

setDefaultTimeout(120_000);

function line(unitPriceMinor: number, taxRateBp = 500): InvoiceLineInput {
  return { quantity: "1", unitPriceMinor: BigInt(unitPriceMinor), taxRateBp, taxName: taxRateBp ? "VAT" : "" };
}

async function setup(name: string) {
  const { db } = await freshDatabase();
  const owner = await ownerWithBusiness(db, name);
  const accounts = await accountsFor(db, owner.ctx);
  const customerRows = await withTenant(db, owner.ctx, (tx) =>
    tx.query<{ id: string }>(
      `insert into customers (business_id, name, phone, email) values ($1, 'P&L Customer', '', '') returning id`,
      [owner.businessId],
    ),
  );
  const categories = await listExpenseCategories(db, owner.ctx);
  return {
    db,
    ctx: owner.ctx,
    businessId: owner.businessId,
    customerId: customerRows[0]!.id,
    cash: accountByCode(accounts, "1000"),
    general: categories[0]!,
  };
}

async function sell(
  db: Db,
  ctx: PermissionContext,
  customerId: string,
  issueDate: string,
  unitPriceMinor: number,
): Promise<string> {
  const draft = await createDraft(db, ctx, { customerId, issueDate, lines: [line(unitPriceMinor)] });
  return (await finalizeInvoice(db, ctx, draft.id)).id;
}

function amountOf(result: ReportResult, line: string): string {
  const amountIndex = result.columns.findIndex((column) => column.key === "amount");
  const row = result.rows.find((cells) => cells[0]!.text === line);
  return row![amountIndex]!.text;
}

describe("profit and loss on an accrual basis", () => {
  test("revenue and expenses come from documents dated in the period, not cash movements", async () => {
    const { db, ctx, businessId, customerId, cash, general } = await setup("Accrual P&L Co");

    // June: invoice 1,000.00 net and 400.00 net, with a 100.00 net credit note -> revenue 1,300.00.
    const first = await sell(db, ctx, customerId, "2026-06-03", 100000);
    await sell(db, ctx, customerId, "2026-06-20", 40000);
    await createCreditNote(db, ctx, {
      invoiceId: first,
      issueDate: "2026-06-11",
      reason: "Returned goods",
      lines: [line(10000)],
    });
    // A draft, a May invoice and a July invoice stay out of June.
    await createDraft(db, ctx, { customerId, issueDate: "2026-06-25", lines: [line(99900)] });
    await sell(db, ctx, customerId, "2026-05-31", 70000);
    await sell(db, ctx, customerId, "2026-07-01", 30000);

    // June expenses: 105.00 rent with 5.00 recoverable tax -> 100.00 expense.
    await createExpense(db, ctx, {
      categoryId: general.id,
      amountMinor: 10500n,
      taxRateBp: 500,
      spentOn: "2026-06-05",
      payee: "Landlord",
      accountId: cash,
    });
    // A July expense stays out of June.
    await createExpense(db, ctx, {
      categoryId: general.id,
      amountMinor: 21000n,
      taxRateBp: 500,
      spentOn: "2026-07-02",
      payee: "Landlord",
      accountId: cash,
    });

    const result = await runReport(db, ctx, profitLossReport, {
      preset: "custom",
      from: "2026-06-01",
      to: "2026-06-30",
      now: new Date("2026-07-05T10:00:00Z"),
    });

    expect(result.title).toBe("Profit and loss");
    expect(amountOf(result, "Revenue")).toBe("1,300.00");
    expect(amountOf(result, "Expenses")).toBe("100.00");
    expect(amountOf(result, "Net profit")).toBe("1,200.00");
    expect(result.notes[0]).toContain("Accrual basis");

    // The ledger agrees for revenue and expense accounts.
    const journal = await withTenant(db, ctx, (tx) =>
      tx.query<{ revenue: string; expenses: string }>(
        `select
           (select coalesce(sum(l.credit_minor - l.debit_minor), 0)::text
              from journal_lines l
              join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
              join accounts a on a.business_id = l.business_id and a.id = l.account_id
             where l.business_id = $1 and a.type = 'revenue'
               and e.entry_date >= $2::date and e.entry_date <= $3::date) as revenue,
           (select coalesce(sum(l.debit_minor - l.credit_minor), 0)::text
              from journal_lines l
              join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
              join accounts a on a.business_id = l.business_id and a.id = l.account_id
             where l.business_id = $1 and a.type = 'expense'
               and e.entry_date >= $2::date and e.entry_date <= $3::date) as expenses`,
        [businessId, result.period.from, result.period.to],
      ),
    );
    expect(journal[0]!.revenue).toBe("130000");
    expect(journal[0]!.expenses).toBe("10000");
  });
});
