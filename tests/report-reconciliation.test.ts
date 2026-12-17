import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { inflateSync } from "node:zlib";
import * as XLSX from "xlsx";
import { parseMoney } from "../src/domain/money";
import type { InvoiceLineInput } from "../src/domain/invoice";
import { createCreditNote } from "../src/server/credit-notes";
import { recordOpeningBalance, reverseWriteOff, writeOffCustomer } from "../src/server/customer-ledger-actions";
import { withTenant, type Db } from "../src/server/db";
import { createDraft, finalizeInvoice } from "../src/server/invoices";
import { createPayment, listPaymentMethods } from "../src/server/payments";
import type { PermissionContext } from "../src/server/rbac";
import { exportReport, reportHeaderRow, reportTotalsRow } from "../src/server/report-export";
import { pdfDrawnText } from "../src/server/reports/reconciliation-c2";
import type { ReportDefinition, ReportRow } from "../src/server/reports/definition";
import {
  assertReceivablesAgeingReconciles,
  assertSalesSummaryReconciles,
  reconcileReceivablesAgeing,
  reconcileSalesSummary,
} from "../src/server/reports/reconciliation";
import { receivablesAgeingReport } from "../src/server/reports/receivables-ageing";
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
  dueDate: string | null = null,
): Promise<string> {
  const draft = await createDraft(db, ctx, {
    customerId,
    issueDate,
    dueDate,
    lines: [line(unitPriceMinor, taxRateBp)],
  });
  return (await finalizeInvoice(db, ctx, draft.id)).id;
}

function totalMinor(result: ReportResult, key: string): bigint {
  const index = result.columns.findIndex((column) => column.key === key);
  return parseMoney(result.totals[index]!.text, result.currency);
}

/** Read every text string drawn in a PDF made by pdf-lib. */
function pdfText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes).toString("latin1");
  const drawn: string[] = [];
  const streamPattern = /(?<!end)stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = streamPattern.exec(raw)) !== null) {
    const start = match.index + match[0].length;
    const end = raw.indexOf("endstream", start);
    if (end === -1) continue;
    let content = Buffer.from(raw.slice(start, end), "latin1");
    const dictionaryStart = raw.lastIndexOf("<<", match.index);
    if (raw.slice(dictionaryStart, match.index).includes("/FlateDecode")) {
      try {
        content = inflateSync(content);
      } catch {
        continue;
      }
    }
    const text = content.toString("latin1");
    if (!text.includes("Tj")) continue;
    const shown = /(?:\((?<literal>(?:[^()\\]|\\.)*)\)|<(?<hex>[0-9A-Fa-f\s]+)>)\s*Tj/g;
    let token: RegExpExecArray | null;
    while ((token = shown.exec(text)) !== null) {
      if (token.groups?.literal !== undefined) {
        drawn.push(token.groups.literal.replace(/\\([()\\])/g, "$1"));
      } else {
        const hex = (token.groups?.hex ?? "").replace(/\s+/g, "");
        drawn.push(Buffer.from(hex, "hex").toString("latin1"));
      }
    }
  }
  return drawn.join("\n");
}

function workbookRows(bytes: Uint8Array): unknown[][] {
  const workbook = XLSX.read(bytes, { type: "array" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]!]!;
  return XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: "" }) as unknown[][];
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

  test("the receivables ageing total equals receivable account 1100 as of the period end", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Recon Ageing Co");
    const ctx = owner.ctx;
    const amina = await addCustomer(db, ctx, owner.businessId, "Amina Traders");
    const beta = await addCustomer(db, ctx, owner.businessId, "Beta Stores");
    const methods = await listPaymentMethods(db, ctx);
    const methodId = methods[0]!.id;

    // Amina: opening balance, two invoices, a credit note, a payment, a write-off
    // and a partial reversal. All dated on or before 15 July.
    await recordOpeningBalance(db, ctx, amina, {
      amountMinor: 30000n,
      asOfDate: "2026-04-01",
      reason: "Notebook balance",
    });
    const amina1 = await sell(db, ctx, amina, "2026-07-01", 100000, 0, "2026-07-10");
    await sell(db, ctx, amina, "2026-07-10", 50000, 0, "2026-08-01");
    await createCreditNote(db, ctx, {
      invoiceId: amina1,
      issueDate: "2026-07-12",
      reason: "Returned goods",
      lines: [line(10000, 0)],
    });
    await createPayment(db, ctx, {
      methodId,
      amountMinor: 15000n,
      customerId: amina,
      paidOn: "2026-07-13",
      allocations: [{ invoiceId: amina1, amountMinor: 15000n }],
    });
    const writtenOff = await writeOffCustomer(db, ctx, amina, {
      amountMinor: 25000n,
      writtenOffOn: "2026-07-13",
      reason: "Uncollectable",
    });
    await reverseWriteOff(db, ctx, amina, writtenOff.id, {
      writtenOffOn: "2026-07-14",
      reason: "Customer paid part after all",
    });

    // Beta: three invoices, with a payment dated after the as-of date.
    const beta1 = await sell(db, ctx, beta, "2026-05-15", 40000, 0, "2026-06-01");
    await sell(db, ctx, beta, "2026-04-20", 25000, 0, "2026-05-01");
    await sell(db, ctx, beta, "2026-03-01", 15000, 0, "2026-03-01");
    await createPayment(db, ctx, {
      methodId,
      amountMinor: 40000n,
      customerId: beta,
      paidOn: "2026-07-20",
      allocations: [{ invoiceId: beta1, amountMinor: 40000n }],
    });

    // A walk-in invoice and one dated after the as-of date.
    await sell(db, ctx, null, "2026-07-15", 10000, 0);
    await sell(db, ctx, amina, "2026-07-20", 9900, 0);

    const asOf15 = {
      preset: "custom" as const,
      from: "2026-07-01",
      to: "2026-07-15",
      now: new Date("2026-07-15T10:00:00Z"),
    };
    const report15 = await runReport(db, ctx, receivablesAgeingReport, asOf15);
    const reconciliation15 = await reconcileReceivablesAgeing(db, ctx, asOf15);

    // Invoices 2,400.00 + opening 300.00 - credit 100.00 - payment 150.00.
    // The 250.00 write-off is fully reversed, so the net write-off is zero.
    expect(reconciliation15.problems).toEqual([]);
    expect(reconciliation15.asOf).toBe("2026-07-15");
    expect(reconciliation15.ageingTotalMinor).toBe("245000");
    expect(reconciliation15.receivableMinor).toBe("245000");
    expect(totalMinor(report15, "total")).toBe(245000n);
    await expect(assertReceivablesAgeingReconciles(db, ctx, asOf15)).resolves.toMatchObject({
      receivableMinor: "245000",
    });

    // The ledger account read directly agrees, and moves correctly past the 20 July documents.
    const ledger15 = await withTenant(db, ctx, (tx) =>
      tx.query<{ balance: string }>(
        `select coalesce(sum(l.debit_minor - l.credit_minor), 0)::text as balance
           from journal_lines l
           join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
           join accounts a on a.business_id = l.business_id and a.id = l.account_id
          where l.business_id = $1 and a.code = '1100' and e.entry_date <= '2026-07-15'`,
        [owner.businessId],
      ),
    );
    expect(ledger15[0]!.balance).toBe("245000");

    const asOf20 = {
      preset: "custom" as const,
      from: "2026-07-01",
      to: "2026-07-20",
      now: new Date("2026-07-20T10:00:00Z"),
    };
    const reconciliation20 = await assertReceivablesAgeingReconciles(db, ctx, asOf20);
    // +99.00 invoice, -400.00 payment.
    expect(reconciliation20.ageingTotalMinor).toBe("214900");
    expect(reconciliation20.receivableMinor).toBe("214900");
  });

  test("the Excel and PDF exports equal the screen result for both reports", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Export Recon Co");
    const ctx = owner.ctx;
    const customerId = await addCustomer(db, ctx, owner.businessId, "Export Customer");
    const first = await sell(db, ctx, customerId, "2026-06-03", 100000, 500, "2026-06-20");
    await sell(db, ctx, customerId, "2026-06-10", 40000, 500, "2026-07-10");
    await createCreditNote(db, ctx, {
      invoiceId: first,
      issueDate: "2026-06-11",
      reason: "Returned goods",
      lines: [line(10000, 500)],
    });

    const options = {
      preset: "custom" as const,
      from: "2026-06-01",
      to: "2026-06-30",
      now: new Date("2026-07-01T10:00:00Z"),
    };

    async function check<Row extends ReportRow>(definition: ReportDefinition<Row>) {
      const screen = await runReport(db, ctx, definition, options);
      expect(screen.rows.length).toBeGreaterThan(0);

      for (const format of ["xlsx", "pdf"] as const) {
        const file = await exportReport(db, ctx, definition, options, format);
        expect(file.result).toEqual(screen);

        if (format === "xlsx") {
          const rows = workbookRows(file.bytes);
          const header = reportHeaderRow(screen);
          expect(rows[header]).toEqual(screen.columns.map((column) => column.label));
          screen.rows.forEach((row, rowIndex) => {
            row.forEach((cell, columnIndex) => {
              expect(rows[header + 1 + rowIndex]![columnIndex]).toBe(cell.numeric ?? cell.text);
            });
          });
          screen.totals.forEach((cell, columnIndex) => {
            expect(rows[reportTotalsRow(screen)]![columnIndex]).toBe(cell.numeric ?? cell.text);
          });
        } else {
          expect(Buffer.from(file.bytes).toString("latin1").startsWith("%PDF-")).toBe(true);
          const text = pdfDrawnText(file.bytes);
          expect(text).toContain(screen.title);
          expect(text).toContain(screen.businessName);
          for (const row of screen.rows) {
            for (const cell of row) {
              if (cell.text) expect(text).toContain(cell.text);
            }
          }
          for (const cell of screen.totals) {
            if (cell.text) expect(text).toContain(cell.text);
          }
        }
      }
    }

    await check(salesSummaryReport);
    await check(receivablesAgeingReport);
  });
});
