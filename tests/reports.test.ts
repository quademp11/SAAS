import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { localDateIn } from "../src/domain/report-period";
import type { InvoiceLineInput } from "../src/domain/invoice";
import { createCreditNote } from "../src/server/credit-notes";
import { withTenant, type Db } from "../src/server/db";
import { createDraft, finalizeInvoice } from "../src/server/invoices";
import type { PermissionContext } from "../src/server/rbac";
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
});
