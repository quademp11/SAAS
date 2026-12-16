import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { localDateIn } from "../src/domain/report-period";
import type { InvoiceLineInput } from "../src/domain/invoice";
import { createCreditNote } from "../src/server/credit-notes";
import { recordOpeningBalance, writeOffCustomer } from "../src/server/customer-ledger-actions";
import { withTenant, type Db } from "../src/server/db";
import { createDraft, finalizeInvoice } from "../src/server/invoices";
import { createPayment, listPaymentMethods } from "../src/server/payments";
import type { PermissionContext } from "../src/server/rbac";
import { receivablesAgeingReport } from "../src/server/reports/receivables-ageing";
import { runReport } from "../src/server/reports/runner";
import { salesSummaryReport } from "../src/server/reports/sales-summary";
import { freshDatabase } from "./support/db";
import { ownerWithBusiness } from "./support/fixtures";

setDefaultTimeout(120_000);

function line(unitPriceMinor = 10000n): InvoiceLineInput {
  return { quantity: "1", unitPriceMinor, taxRateBp: 500, taxName: "VAT" };
}

async function setup(name: string, currency = "AED") {
  const { db } = await freshDatabase();
  const owner = await ownerWithBusiness(db, name, currency);
  const rows = await withTenant(db, owner.ctx, (tx) =>
    tx.query<{ id: string }>(
      `insert into customers (business_id, name, phone, email)
       values ($1, 'Report Customer', '', '') returning id`,
      [owner.businessId],
    ),
  );
  return { db, ctx: owner.ctx, businessId: owner.businessId, customerId: rows[0]!.id };
}

async function sell(
  db: Db,
  ctx: PermissionContext,
  customerId: string,
  issueDate: string,
  unitPriceMinor: number,
): Promise<string> {
  const draft = await createDraft(db, ctx, {
    customerId,
    issueDate,
    lines: [line(BigInt(unitPriceMinor))],
  });
  const finalized = await finalizeInvoice(db, ctx, draft.id);
  return finalized.id;
}

describe("the sales summary report", () => {
  test("groups invoices and credit notes by day, totals them, and leaves drafts and other periods out", async () => {
    const { db, ctx, businessId, customerId } = await setup("Sales Report Co");

    // 5 June: two invoices, 1,050.00 and 210.00.
    const first = await sell(db, ctx, customerId, "2026-06-05", 100000);
    await sell(db, ctx, customerId, "2026-06-05", 20000);
    // 12 June: one invoice 525.00 and a credit note of 105.00 against the first.
    const second = await sell(db, ctx, customerId, "2026-06-12", 50000);
    await createCreditNote(db, ctx, {
      invoiceId: first,
      issueDate: "2026-06-12",
      reason: "Returned goods",
      lines: [line(10000n)],
    });
    // A draft, an invoice in May and an invoice in July: none belongs in June.
    await createDraft(db, ctx, { customerId, issueDate: "2026-06-20", lines: [line(99900n)] });
    await sell(db, ctx, customerId, "2026-05-31", 70000);
    await sell(db, ctx, customerId, "2026-07-01", 30000);

    const result = await runReport(db, ctx, salesSummaryReport, {
      preset: "custom",
      from: "2026-06-01",
      to: "2026-06-30",
      now: new Date("2026-07-02T10:00:00Z"),
    });

    expect(result.columns.map((column) => column.key)).toEqual([
      "day",
      "invoices",
      "netSales",
      "tax",
      "grossSales",
      "creditNotes",
      "creditNet",
      "creditTax",
      "creditTotal",
      "netAfterCredits",
    ]);
    expect(result.rows.map((row) => row.map((cell) => cell.text))).toEqual([
      ["2026-06-05", "2", "1,200.00", "60.00", "1,260.00", "0", "0.00", "0.00", "0.00", "1,260.00"],
      ["2026-06-12", "1", "500.00", "25.00", "525.00", "1", "100.00", "5.00", "105.00", "420.00"],
    ]);
    expect(result.totals.map((cell) => cell.text)).toEqual([
      "",
      "3",
      "1,700.00",
      "85.00",
      "1,785.00",
      "1",
      "100.00",
      "5.00",
      "105.00",
      "1,680.00",
    ]);
    // Numeric cells stay numeric for Excel.
    expect(result.totals[4]!.numeric).toBe(1785);
    expect(result.totals[9]!.numeric).toBe(1680);
    expect(result.period).toMatchObject({ from: "2026-06-01", to: "2026-06-30", label: "Custom" });

    // The stored document totals still agree with the raw rows read above.
    const raw = await withTenant(db, ctx, (tx) =>
      tx.query<{ invoices: string; credits: string }>(
        `select
           (select coalesce(sum(total_minor), 0)::text from invoices
             where business_id = $1 and finalized_at is not null
               and issue_date between '2026-06-01' and '2026-06-30') as invoices,
           (select coalesce(sum(total_minor), 0)::text from credit_notes
             where business_id = $1 and issue_date between '2026-06-01' and '2026-06-30') as credits`,
        [businessId],
      ),
    );
    expect(raw[0]!.invoices).toBe("178500");
    expect(raw[0]!.credits).toBe("10500");
  });

  test("a sale at 23:50 local time falls in the local month, not the UTC month", async () => {
    const { db, ctx, businessId, customerId } = await setup("Late Sale Co");
    await withTenant(db, ctx, (tx) =>
      tx.query(`update businesses set timezone = 'America/New_York' where id = $1`, [businessId]),
    );

    // 30 June 2026 23:50 in New York is 1 July 2026 03:50 UTC.
    const saleInstant = new Date("2026-07-01T03:50:00Z");
    const saleDate = localDateIn("America/New_York", saleInstant);
    expect(saleDate).toBe("2026-06-30");
    await sell(db, ctx, customerId, saleDate, 100000);

    // Five minutes after the sale, the business's "this month" is still June.
    const june = await runReport(db, ctx, salesSummaryReport, {
      preset: "this_month",
      now: new Date("2026-07-01T03:55:00Z"),
    });
    expect(june.period).toMatchObject({ from: "2026-06-01", to: "2026-06-30" });
    expect(june.rows.map((row) => row[0]!.text)).toEqual(["2026-06-30"]);
    expect(june.totals[1]!.text).toBe("1");
    expect(june.totals[4]!.text).toBe("1,050.00");

    // An hour later the local date is 1 July, and July's report has the sale not at all.
    const july = await runReport(db, ctx, salesSummaryReport, {
      preset: "this_month",
      now: new Date("2026-07-01T05:00:00Z"),
    });
    expect(july.period).toMatchObject({ from: "2026-07-01", to: "2026-07-31" });
    expect(july.rows).toEqual([]);
    expect(july.totals[1]!.text).toBe("0");
    expect(july.totals[4]!.text).toBe("0.00");
  });

  test("orders days as calendar dates and sums large totals exactly", async () => {
    const { db, ctx, customerId } = await setup("Large Total Co");
    // Three invoices across two days, each 123,456,789.01 with no tax.
    await sell(db, ctx, customerId, "2026-06-10", 12_345_678_901);
    await sell(db, ctx, customerId, "2026-06-09", 12_345_678_901);
    await sell(db, ctx, customerId, "2026-06-10", 12_345_678_901);

    const result = await runReport(db, ctx, salesSummaryReport, {
      preset: "custom",
      from: "2026-06-01",
      to: "2026-06-30",
      now: new Date("2026-07-02T10:00:00Z"),
    });
    expect(result.rows.map((row) => row[0]!.text)).toEqual(["2026-06-09", "2026-06-10"]);
    expect(result.rows[0]![2]!.text).toBe("123,456,789.01");
    expect(result.rows[1]![2]!.text).toBe("246,913,578.02");
    expect(result.totals[2]!.text).toBe("370,370,367.03");
  });

  test("the daylight-saving change does not move the local month boundary", async () => {
    const { db, ctx, businessId } = await setup("DST Report Co");
    await withTenant(db, ctx, (tx) =>
      tx.query(`update businesses set timezone = 'America/New_York' where id = $1`, [businessId]),
    );
    // 03:30 UTC on 1 November 2026 is 23:30 on 31 October in New York (EDT).
    const october = await runReport(db, ctx, salesSummaryReport, {
      preset: "this_month",
      now: new Date("2026-11-01T03:30:00Z"),
    });
    expect(october.period).toMatchObject({ from: "2026-10-01", to: "2026-10-31" });
    // 05:30 UTC on 1 November is 01:30 on 1 November in New York.
    const november = await runReport(db, ctx, salesSummaryReport, {
      preset: "this_month",
      now: new Date("2026-11-01T05:30:00Z"),
    });
    expect(november.period).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
  });
});

async function addCustomer(db: Db, ctx: PermissionContext, businessId: string, name: string): Promise<string> {
  const rows = await withTenant(db, ctx, (tx) =>
    tx.query<{ id: string }>(
      `insert into customers (business_id, name, phone, email) values ($1, $2, '', '') returning id`,
      [businessId, name],
    ),
  );
  return rows[0]!.id;
}

async function sellWithDue(
  db: Db,
  ctx: PermissionContext,
  customerId: string | null,
  issueDate: string,
  dueDate: string | null,
  amountMinor: number,
): Promise<string> {
  const draft = await createDraft(db, ctx, {
    customerId,
    issueDate,
    dueDate,
    lines: [{ quantity: "1", unitPriceMinor: BigInt(amountMinor), taxRateBp: 0, taxName: "" }],
  });
  return (await finalizeInvoice(db, ctx, draft.id)).id;
}

describe("the receivables ageing report", () => {
  test("buckets each customer's open items as of the period end and keeps later documents out", async () => {
    const { db, ctx, businessId, customerId: amina } = await setup("Ageing Co");
    const beta = await addCustomer(db, ctx, businessId, "Beta Stores");

    // Amina: an opening balance aged from April, two invoices and a write-off.
    await recordOpeningBalance(db, ctx, amina, {
      amountMinor: 30000n,
      asOfDate: "2026-04-01",
      reason: "Notebook balance",
    });
    await sellWithDue(db, ctx, amina, "2026-07-01", "2026-07-10", 100000);
    await sellWithDue(db, ctx, amina, "2026-07-10", "2026-08-01", 50000);
    await writeOffCustomer(db, ctx, amina, {
      amountMinor: 20000n,
      writtenOffOn: "2026-07-14",
      reason: "Uncollectable part",
    });

    // Beta: three invoices in three buckets. One is paid after the as-of date,
    // so it must still be open in a report as of 15 July.
    const beta1 = await sellWithDue(db, ctx, beta, "2026-05-15", "2026-06-01", 40000);
    await sellWithDue(db, ctx, beta, "2026-04-20", "2026-05-01", 25000);
    await sellWithDue(db, ctx, beta, "2026-03-01", "2026-03-01", 15000);
    const methods = await listPaymentMethods(db, ctx);
    await createPayment(db, ctx, {
      methodId: methods[0]!.id,
      amountMinor: 40000n,
      customerId: beta,
      paidOn: "2026-07-20",
      allocations: [{ invoiceId: beta1, amountMinor: 40000n }],
    });

    // A walk-in invoice (no customer) due today, and an invoice dated after as-of.
    await sellWithDue(db, ctx, null, "2026-07-15", null, 10000);
    await sellWithDue(db, ctx, amina, "2026-07-20", "2026-07-20", 9900);

    const result = await runReport(db, ctx, receivablesAgeingReport, {
      preset: "custom",
      from: "2026-07-01",
      to: "2026-07-15",
      now: new Date("2026-07-15T10:00:00Z"),
    });

    expect(result.id).toBe("receivables_ageing");
    expect(result.columns.map((column) => column.label)).toEqual([
      "Customer",
      "Current",
      "1-30 days",
      "31-60 days",
      "61-90 days",
      "Over 90 days",
      "Total",
    ]);
    expect(result.rows.map((row) => row.map((cell) => cell.text))).toEqual([
      ["(No customer)", "100.00", "0.00", "0.00", "0.00", "0.00", "100.00"],
      ["Beta Stores", "0.00", "0.00", "400.00", "250.00", "150.00", "800.00"],
      ["Report Customer", "500.00", "800.00", "0.00", "0.00", "300.00", "1,600.00"],
    ]);
    expect(result.totals.map((cell) => cell.text)).toEqual([
      "",
      "600.00",
      "800.00",
      "400.00",
      "250.00",
      "450.00",
      "2,500.00",
    ]);
    expect(result.notes[0]).toContain("as of 2026-07-15");

    // Moving the as-of date past the payment and the later invoice brings them in.
    const later = await runReport(db, ctx, receivablesAgeingReport, {
      preset: "custom",
      from: "2026-07-01",
      to: "2026-07-20",
      now: new Date("2026-07-20T10:00:00Z"),
    });
    const betaRow = later.rows.find((row) => row[0]!.text === "Beta Stores")!;
    expect(betaRow[3]!.text).toBe("0.00");
    expect(betaRow[6]!.text).toBe("400.00");
    const aminaRow = later.rows.find((row) => row[0]!.text === "Report Customer")!;
    // Current is 500.00 + the 99.00 invoice dated 20 July.
    expect(aminaRow[1]!.text).toBe("599.00");
    expect(aminaRow[2]!.text).toBe("800.00");
    expect(aminaRow[6]!.text).toBe("1,699.00");
  });
});
