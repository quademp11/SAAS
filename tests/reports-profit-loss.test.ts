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

function detailOf(result: ReportResult, line: string): string {
  const detailIndex = result.columns.findIndex((column) => column.key === "detail");
  const row = result.rows.find((cells) => cells[0]!.text === line);
  return row![detailIndex]!.text;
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
    expect(amountOf(result, "General expenses")).toBe("100.00");
    expect(amountOf(result, "Total expenses")).toBe("100.00");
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

  test("cost of goods comes from product costs only, and a credit note reverses its part", async () => {
    const { db, ctx, businessId, customerId } = await setup("Costed P&L Co");
    const productRows = await withTenant(db, ctx, (tx) =>
      tx.query<{ id: string }>(
        `insert into products (business_id, name, sku, price_minor, cost_minor)
         values ($1, 'Costed Widget', 'W-1', 10000, 6000) returning id`,
        [businessId],
      ),
    );
    const productId = productRows[0]!.id;

    // Two units at 100.00 with tax, product cost 60.00 each -> cost 120.00.
    const draft = await createDraft(db, ctx, {
      customerId,
      issueDate: "2026-06-03",
      lines: [
        { quantity: "2", unitPriceMinor: 10000n, taxRateBp: 500, taxName: "VAT", productId },
        { quantity: "1", unitPriceMinor: 10000n, taxRateBp: 500, taxName: "VAT", description: "Installation" },
      ],
    });
    const invoice = await finalizeInvoice(db, ctx, draft.id);

    // Credit one unit of the product: revenue falls 100.00 and cost falls 60.00.
    await createCreditNote(db, ctx, {
      invoiceId: invoice.id,
      issueDate: "2026-06-10",
      reason: "Returned one unit",
      lines: [{ quantity: "1", unitPriceMinor: 10000n, taxRateBp: 500, taxName: "VAT", productId }],
    });

    // A later product cost change must not rewrite the finalized invoice.
    await withTenant(db, ctx, (tx) =>
      tx.query(`update products set cost_minor = 99999 where business_id = $1 and id = $2`, [businessId, productId]),
    );

    const result = await runReport(db, ctx, profitLossReport, {
      preset: "custom",
      from: "2026-06-01",
      to: "2026-06-30",
      now: new Date("2026-07-05T10:00:00Z"),
    });
    // Revenue: (200 + 100) - 100 = 200 net. Cost: 120 - 60 = 60. Gross profit 140.
    expect(amountOf(result, "Revenue")).toBe("200.00");
    expect(amountOf(result, "Cost of goods sold")).toBe("60.00");
    expect(amountOf(result, "Gross profit")).toBe("140.00");
    expect(amountOf(result, "Total expenses")).toBe("0.00");
    expect(amountOf(result, "Net profit")).toBe("140.00");

    const snapshots = await withTenant(db, ctx, (tx) =>
      tx.query<{ product_id: string | null; cost_known: boolean; cost_minor: string; cost: string | null }>(
        `select l.product_id, l.cost_known, l.cost_minor::text,
                p.cost_minor::text as cost
           from invoice_lines l
           left join products p on p.business_id = l.business_id and p.id = l.product_id
          where l.business_id = $1 and l.invoice_id = $2
          order by l.position asc`,
        [businessId, invoice.id],
      ),
    );
    expect(snapshots.map((row) => [row.cost_known, row.cost_minor])).toEqual([
      [true, "6000"],
      [false, "0"],
    ]);

    const ledger = await withTenant(db, ctx, (tx) =>
      tx.query<{ code: string; balance: string }>(
        `select a.code, coalesce(sum(l.debit_minor - l.credit_minor), 0)::text as balance
           from accounts a
           left join journal_lines l on l.business_id = a.business_id and l.account_id = a.id
          where a.business_id = $1 and a.code in ('5000', '1200')
          group by a.code order by a.code`,
        [businessId],
      ),
    );
    expect(ledger).toEqual([
      { code: "1200", balance: "-6000" },
      { code: "5000", balance: "6000" },
    ]);
  });

  test("expenses are split by category, keep non-recoverable tax in the expense, and match the journal", async () => {
    const { db, ctx, businessId, cash, general } = await setup("Category P&L Co");
    const { createExpenseCategory, reverseExpense } = await import("../src/server/expenses");
    const utilities = await createExpenseCategory(db, ctx, { name: "Utilities" });

    // General: 105.00 with 5.00 recoverable tax -> 100.00 expense.
    await createExpense(db, ctx, {
      categoryId: general.id,
      amountMinor: 10500n,
      taxRateBp: 500,
      spentOn: "2026-06-02",
      payee: "Landlord",
      accountId: cash,
    });
    // General: 21.00 with 1.00 non-recoverable tax -> the whole 21.00 is an expense.
    await createExpense(db, ctx, {
      categoryId: general.id,
      amountMinor: 2100n,
      taxRateBp: 500,
      taxRecoverable: false,
      spentOn: "2026-06-03",
      payee: "Coffee shop",
      accountId: cash,
    });
    // Utilities: 42.00, plus 21.00 that is reversed in the same month.
    await createExpense(db, ctx, {
      categoryId: utilities.id,
      amountMinor: 4200n,
      spentOn: "2026-06-04",
      payee: "Electricity",
      accountId: cash,
    });
    const reversed = await createExpense(db, ctx, {
      categoryId: utilities.id,
      amountMinor: 2100n,
      spentOn: "2026-06-05",
      payee: "Wrong bill",
      accountId: cash,
    });
    await reverseExpense(db, ctx, reversed.id, { reversedOn: "2026-06-06", reason: "Entered twice" });

    // A manual journal posting to the operating expenses account (50.00) has
    // no category and must still appear so the total equals the ledger.
    const accounts = await accountsFor(db, ctx);
    const operating = accountByCode(accounts, "6000");
    const { postEntry } = await import("../src/server/ledger");
    await postEntry(db, ctx, {
      entryDate: "2026-06-07",
      memo: "Manual expense adjustment",
      lines: [
        { accountId: operating, debitMinor: 5000n, creditMinor: 0n },
        { accountId: cash, debitMinor: 0n, creditMinor: 5000n },
      ],
    });

    const result = await runReport(db, ctx, profitLossReport, {
      preset: "custom",
      from: "2026-06-01",
      to: "2026-06-30",
      now: new Date("2026-07-05T10:00:00Z"),
    });
    expect(amountOf(result, "General expenses")).toBe("121.00");
    expect(amountOf(result, "Utilities")).toBe("42.00");
    expect(amountOf(result, "Operating expenses")).toBe("50.00");
    expect(amountOf(result, "Total expenses")).toBe("213.00");
    // Revenue is zero here, so the net is the negative of total expenses.
    expect(amountOf(result, "Net profit")).toBe("-213.00");

    const journal = await withTenant(db, ctx, (tx) =>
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
    expect(journal[0]!.expense).toBe("21300");
  });

  test("says plainly when cost is missing and never shows a precise-looking margin", async () => {
    const { db, ctx, businessId, customerId } = await setup("Missing Cost P&L Co");
    const productRows = await withTenant(db, ctx, (tx) =>
      tx.query<{ id: string }>(
        `insert into products (business_id, name, sku, price_minor, cost_minor)
         values ($1, 'Costed Item', 'C-1', 10000, 6000) returning id`,
        [businessId],
      ),
    );
    const productId = productRows[0]!.id;

    // Revenue 200.00: one costed line (cost 60.00) and one line with no product cost.
    const draft = await createDraft(db, ctx, {
      customerId,
      issueDate: "2026-06-03",
      lines: [
        { quantity: "1", unitPriceMinor: 10000n, taxRateBp: 0, taxName: "", productId },
        { quantity: "1", unitPriceMinor: 10000n, taxRateBp: 0, taxName: "", description: "Uncosted service" },
      ],
    });
    await finalizeInvoice(db, ctx, draft.id);

    const result = await runReport(db, ctx, profitLossReport, {
      preset: "custom",
      from: "2026-06-01",
      to: "2026-06-30",
      now: new Date("2026-07-05T10:00:00Z"),
    });
    expect(amountOf(result, "Revenue")).toBe("200.00");
    expect(amountOf(result, "Cost of goods sold")).toBe("60.00");
    expect(amountOf(result, "Gross profit")).toBe("140.00");
    expect(detailOf(result, "Cost of goods sold")).toContain("cost of goods missing for 1 item");
    expect(detailOf(result, "Gross profit")).toContain("Margin not reliable");
    expect(detailOf(result, "Gross profit")).not.toContain("%");
    expect(detailOf(result, "Net profit")).not.toContain("%");
    expect(result.notes.join(" ").toLowerCase()).toContain("cost of goods missing for 1 item");
    expect(result.notes.join(" ")).toContain("overstated by an unknown amount");
  });

  test("shows a precise margin only when every line in the period has a product cost", async () => {
    const { db, ctx, businessId, customerId } = await setup("Complete Cost P&L Co");
    const productRows = await withTenant(db, ctx, (tx) =>
      tx.query<{ id: string }>(
        `insert into products (business_id, name, sku, price_minor, cost_minor)
         values ($1, 'Costed Item', 'C-1', 10000, 6000) returning id`,
        [businessId],
      ),
    );
    const productId = productRows[0]!.id;
    const draft = await createDraft(db, ctx, {
      customerId,
      issueDate: "2026-06-03",
      lines: [{ quantity: "1", unitPriceMinor: 10000n, taxRateBp: 0, taxName: "", productId }],
    });
    await finalizeInvoice(db, ctx, draft.id);

    const result = await runReport(db, ctx, profitLossReport, {
      preset: "custom",
      from: "2026-06-01",
      to: "2026-06-30",
      now: new Date("2026-07-05T10:00:00Z"),
    });
    expect(detailOf(result, "Gross profit")).toContain("Gross margin 40.0%");
    expect(detailOf(result, "Net profit")).toContain("Net margin 40.0%");
    expect(result.notes.join(" ")).toContain("Every finalized invoice line in the period has a product cost");
  });
});
