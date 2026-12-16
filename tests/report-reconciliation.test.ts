import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { parseMoney } from "../src/domain/money";
import type { InvoiceLineInput } from "../src/domain/invoice";
import { createCreditNote } from "../src/server/credit-notes";
import { withTenant, type Db } from "../src/server/db";
import { createDraft, finalizeInvoice } from "../src/server/invoices";
import type { PermissionContext } from "../src/server/rbac";
import { assertSalesSummaryReconciles, reconcileSalesSummary } from "../src/server/reports/reconciliation";
import { runReport, type ReportResult } from "../src/server/reports/runner";
import { salesSummaryReport } from "../src/server/reports/sales-summary";
import { freshDatabase } from "./support/db";
import { ownerWithBusiness } from "./support/fixtures";

setDefaultTimeout(120_000);

function line(unitPriceMinor: number, taxRateBp = 500): InvoiceLineInput {
  return { quantity: "1", unitPriceMinor: BigInt(unitPriceMinor), taxRateBp, taxName: taxRateBp ? "VAT" : "" };
}

async function addCustomer(db: Db, ctx: PermissionContext, businessId: string, name: string): Promise<string> {
  const rows = await withTenant(db, ctx, (tx) =>
    tx.query<{ id: string }>(
      `insert into customers (business_id, name, phone, email) values ($1, $2, '', '') returning id`,
      [businessId, name],
    ),
  );
  return rows[0]!.id;
}

async function sell(
  db: Db,
  ctx: PermissionContext,
  customerId: string | null,
  issueDate: string,
  unitPriceMinor: number,
  taxRateBp = 500,
): Promise<string> {
  const draft = await createDraft(db, ctx, {
    customerId,
    issueDate,
    lines: [line(unitPriceMinor, taxRateBp)],
  });
  return (await finalizeInvoice(db, ctx, draft.id)).id;
}

function totalMinor(result: ReportResult, key: string): bigint {
  const index = result.columns.findIndex((column) => column.key === key);
  return parseMoney(result.totals[index]!.text, result.currency);
}

describe("report reconciliations", () => {
  test("the sales report equals finalized invoices minus credit notes", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Recon Sales Co");
    const ctx = owner.ctx;
    const customerId = await addCustomer(db, ctx, owner.businessId, "Recon Customer");

    // June: invoice 1,050.00, invoice 420.00, and a 105.00 credit note.
    const first = await sell(db, ctx, customerId, "2026-06-03", 100000);
    await sell(db, ctx, customerId, "2026-06-10", 40000);
    await createCreditNote(db, ctx, {
      invoiceId: first,
      issueDate: "2026-06-11",
      reason: "Returned goods",
      lines: [line(10000)],
    });
    // A draft and a July invoice must not change the June reconciliation.
    await createDraft(db, ctx, { customerId, issueDate: "2026-06-20", lines: [line(99900)] });
    await sell(db, ctx, customerId, "2026-07-01", 20000);

    const options = {
      preset: "custom" as const,
      from: "2026-06-01",
      to: "2026-06-30",
      now: new Date("2026-07-02T10:00:00Z"),
    };

    const report = await runReport(db, ctx, salesSummaryReport, options);
    const reconciliation = await reconcileSalesSummary(db, ctx, options);

    expect(reconciliation.problems).toEqual([]);
    expect(reconciliation.invoiceNetMinor).toBe("140000");
    expect(reconciliation.invoiceTaxMinor).toBe("7000");
    expect(reconciliation.invoiceGrossMinor).toBe("147000");
    expect(reconciliation.creditNetMinor).toBe("10000");
    expect(reconciliation.creditTaxMinor).toBe("500");
    expect(reconciliation.creditTotalMinor).toBe("10500");

    // The report keeps invoice totals and credit-note totals apart, and its
    // "Net after credits" is exactly invoices minus credit notes.
    expect(totalMinor(report, "netSales")).toBe(140000n);
    expect(totalMinor(report, "tax")).toBe(7000n);
    expect(totalMinor(report, "grossSales")).toBe(147000n);
    expect(totalMinor(report, "creditTotal")).toBe(10500n);
    expect(totalMinor(report, "netAfterCredits")).toBe(147000n - 10500n);
    expect(totalMinor(report, "netAfterCredits")).toBe((140000n - 10000n) + (7000n - 500n));
    expect(reconciliation.reportNetMinor).toBe("140000");
    expect(reconciliation.reportTaxMinor).toBe("7000");
    expect(reconciliation.reportGrossMinor).toBe("147000");
    expect(reconciliation.reportCreditTotalMinor).toBe("10500");
    expect(reconciliation.reportNetAfterCreditsMinor).toBe("136500");

    await expect(assertSalesSummaryReconciles(db, ctx, options)).resolves.toMatchObject({
      reportNetAfterCreditsMinor: "136500",
    });
  });
});
