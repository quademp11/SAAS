import { describe, expect, setDefaultTimeout, test } from "bun:test";
import type { InvoiceLineInput } from "../src/domain/invoice";
import { createCreditNote } from "../src/server/credit-notes";
import { getCustomerLedger } from "../src/server/customer-ledger";
import {
  draftReminder,
  recordOpeningBalance,
  reverseWriteOff,
  writeOffCustomer,
} from "../src/server/customer-ledger-actions";
import { withTenant, type Db } from "../src/server/db";
import { ConflictError } from "../src/server/errors";
import { createDraft, finalizeInvoice } from "../src/server/invoices";
import { createPayment, listPaymentMethods } from "../src/server/payments";
import { reconcileBusiness } from "../src/server/reconciliation";
import type { PermissionContext } from "../src/server/rbac";
import { customerStatementPdf, customerStatementXlsx } from "../src/server/statement-export";
import { freshDatabase } from "./support/db";
import { ownerWithBusiness } from "./support/fixtures";

/**
 * One customer's whole story, in the order an accountant would tell it:
 * a notebook balance, two invoices, a part payment, an advance, a credit note,
 * a write-off that is reversed, and a write-off that stands. Every figure is
 * then checked against the journal and against the statement read.
 */

setDefaultTimeout(120_000);

function line(overrides: Partial<InvoiceLineInput> = {}): InvoiceLineInput {
  return { quantity: "1", unitPriceMinor: 10000n, taxRateBp: 500, taxName: "VAT", ...overrides };
}

async function setup(name: string) {
  const { db } = await freshDatabase();
  const owner = await ownerWithBusiness(db, name);
  const rows = await withTenant(db, owner.ctx, (tx) =>
    tx.query<{ id: string }>(
      `insert into customers (business_id, name, phone, email)
       values ($1, 'Amina Traders', '+971 50 111 2233', 'amina@example.test') returning id`,
      [owner.businessId],
    ),
  );
  const methods = await listPaymentMethods(db, owner.ctx);
  return { db, ctx: owner.ctx, customerId: rows[0]!.id, methodId: methods[0]!.id };
}

async function setCreditLimit(db: Db, ctx: PermissionContext, customerId: string, limit: number, mode: "off" | "warn" | "block") {
  await withTenant(db, ctx, async (tx) => {
    await tx.query(`update customers set credit_limit_minor = $3 where business_id = $1 and id = $2`, [ctx.businessId, customerId, limit]);
    await tx.query(`update businesses set credit_limit_mode = $2 where id = $1`, [ctx.businessId, mode]);
  });
}

describe("the customer statement, start to finish", () => {
  test("the ledger, the ageing and the accounting all agree after every document", async () => {
    const { db, ctx, customerId, methodId } = await setup("Statement Co");

    // 1. Debt carried over from a notebook: 1,000.00.
    await recordOpeningBalance(db, ctx, customerId, {
      amountMinor: 100000n,
      asOfDate: "2026-01-05",
      reason: "Balance carried from the 2025 notebook",
    });

    // 2. Invoice A: 1,000.00 net + 5% VAT = 1,050.00.
    const invoiceA = await finalizeInvoice(
      db,
      ctx,
      (await createDraft(db, ctx, { customerId, lines: [line({ unitPriceMinor: 100000n })] })).id,
    );

    // 3. A part payment of 400.00 against invoice A.
    await createPayment(db, ctx, {
      methodId,
      amountMinor: 40000n,
      customerId,
      allocations: [{ invoiceId: invoiceA.id, amountMinor: 40000n }],
    });

    // 4. An advance of 250.00 that is not allocated to any invoice.
    await createPayment(db, ctx, { methodId, amountMinor: 25000n, customerId });

    // 5. Invoice B: 2,000.00 net + 5% VAT = 2,100.00.
    const invoiceB = await finalizeInvoice(
      db,
      ctx,
      (await createDraft(db, ctx, { customerId, lines: [line({ unitPriceMinor: 200000n })] })).id,
    );

    // 6. A credit note on B: 100.00 net + 5% VAT = 105.00.
    await createCreditNote(db, ctx, {
      invoiceId: invoiceB.id,
      reason: "One case returned",
      lines: [line({ unitPriceMinor: 10000n })],
    });

    // 7. A write-off of 300.00 that the customer pays after all, so it is reversed.
    const writtenOff = await writeOffCustomer(db, ctx, customerId, {
      amountMinor: 30000n,
      writtenOffOn: "2026-03-01",
      reason: "Customer went quiet for sixty days",
    });
    await reverseWriteOff(db, ctx, customerId, writtenOff.id, {
      writtenOffOn: "2026-03-20",
      reason: "The customer paid after all",
    });

    // 8. A write-off of 200.00 that stands.
    await writeOffCustomer(db, ctx, customerId, {
      amountMinor: 20000n,
      writtenOffOn: "2026-03-25",
      reason: "Business closed, debt unrecoverable",
    });

    const ledger = await getCustomerLedger(db, ctx, customerId);

    // Debits 1,000 + 1,050 + 2,100 + the 300 reversal = 4,450.00.
    // Credits 400 + 250 + 105 + 300 + 200 = 1,255.00.
    expect(ledger.totalDebitMinor).toBe("445000");
    expect(ledger.totalCreditMinor).toBe("125500");
    expect(ledger.balanceMinor).toBe("319500");
    expect(ledger.balanceLabel).toBe("AED 3,195.00");
    // The advance is netted into the positive balance. The money held on
    // account is reported separately by the reconciliation below.
    expect(ledger.customerCreditMinor).toBe("0");
    const kinds = ledger.entries.reduce<Record<string, number>>((count, entry) => {
      count[entry.kind] = (count[entry.kind] ?? 0) + 1;
      return count;
    }, {});
    expect(kinds).toEqual({
      invoice: 2,
      payment: 2,
      credit_note: 1,
      opening_balance: 1,
      write_off: 2,
      write_off_reversal: 1,
    });

    const report = await reconcileBusiness(db, ctx);

    // The accounting agrees with itself and with the documents.
    expect(report.problems).toEqual([]);
    expect(report.trialBalanceMinor).toBe("0");
    expect(report.unbalancedLedgerDocuments).toBe(0);
    expect(report.openInvoiceMinor).toBe("264500"); // 65,000 + 199,500
    expect(report.openingBalanceMinor).toBe("100000");
    expect(report.writeOffMinor).toBe("20000"); // 300 written off, 300 reversed, 200 kept
    expect(report.receivableMinor).toBe("344500");
    expect(report.customerCreditMinor).toBe("25000");
    expect(report.expectedCustomerCreditMinor).toBe("25000");

    // The statement's ageing is the receivable: what is still owed, aged.
    expect(ledger.ageingTotalMinor).toBe(report.receivableMinor);
    expect(ledger.ageingTotalMinor).toBe("344500");
    expect(ledger.ageing.reduce((sum, bucket) => sum + BigInt(bucket.minor), 0n)).toBe(344500n);

    // The customer's net balance is the receivable less the customer credits.
    // "Customer credits" is money held for the customer: the unapplied part of
    // a payment (the 250.00 advance here) plus any credit-note part that went
    // to the customer rather than to an invoice. So 3,445.00 − 250.00 = 3,195.00.
    // The ledger itself nets the advance into its positive balance, which is
    // why its own `customerCreditMinor` is zero; the credit account (2200) is
    // the figure that must be subtracted.
    expect(BigInt(ledger.balanceMinor)).toBe(
      BigInt(report.receivableMinor) - BigInt(report.customerCreditMinor),
    );
    expect(BigInt(report.receivableMinor) - BigInt(report.customerCreditMinor)).toBe(319500n);
    expect(ledger.customerCreditMinor).toBe("0");

    // Every journal line in the business balances, entry by entry.
    const unbalanced = await withTenant(db, ctx, (tx) =>
      tx.query<{ broken: string }>(
        `select count(*)::text as broken from (
           select e.id
             from journal_entries e
             join journal_lines l on l.business_id = e.business_id and l.entry_id = e.id
            where e.business_id = $1
            group by e.id
           having sum(l.debit_minor) <> sum(l.credit_minor)
         ) broken_entries`,
        [ctx.businessId],
      ),
    );
    expect(unbalanced[0]!.broken).toBe("0");

    // Reminder drafts: WhatsApp is a link, email is queued, nothing is sent.
    const whatsapp = await draftReminder(db, ctx, customerId, { channel: "whatsapp" });
    expect(whatsapp.whatsappUrl).toContain("wa.me");
    expect(whatsapp.text).toContain("3,195.00");
    expect(whatsapp.emailQueued).toBe(false);
    const email = await draftReminder(db, ctx, customerId, { channel: "email" });
    expect(email.emailQueued).toBe(true);
    const queued = await withTenant(db, ctx, (tx) =>
      tx.query<{ status: string; template: string; to_address: string }>(
        `select status, template, to_address from email_queue order by created_at desc limit 1`,
        [],
      ),
    );
    expect(queued[0]).toMatchObject({ template: "reminder", to_address: "amina@example.test" });
    expect(queued[0]!.status).not.toBe("sent");
  });

  test("the credit limit warns, blocks, and lets an owner override with an audit row", async () => {
    const { db, ctx, customerId } = await setup("Limit Co");
    await setCreditLimit(db, ctx, customerId, 100000, "block");

    const draft = await createDraft(db, ctx, { customerId, lines: [line({ unitPriceMinor: 200000n })] });
    await expect(finalizeInvoice(db, ctx, draft.id)).rejects.toBeInstanceOf(ConflictError);

    const overridden = await finalizeInvoice(db, ctx, draft.id, undefined, { overrideCreditLimit: true });
    expect(overridden.status).toBe("finalized");

    const audit = await withTenant(db, ctx, (tx) =>
      tx.query<{ action: string }>(
        `select action from audit_log where business_id = $1 and entity_id = $2 order by created_at`,
        [ctx.businessId, draft.id],
      ),
    );
    expect(audit.map((row) => row.action)).toContain("invoice.credit_limit.override");

    // A salesperson holds no override permission, even if the flag is sent.
    await setCreditLimit(db, ctx, customerId, 100000, "block");
    const second = await createDraft(db, ctx, { customerId, lines: [line({ unitPriceMinor: 200000n })] });
    const sales = { ...ctx, role: "sales" as const };
    await expect(
      finalizeInvoice(db, sales, second.id, undefined, { overrideCreditLimit: true }),
    ).rejects.toBeInstanceOf(ConflictError);

    // Warn lets the sale through without an override.
    await setCreditLimit(db, ctx, customerId, 100000, "warn");
    const third = await createDraft(db, ctx, { customerId, lines: [line({ unitPriceMinor: 200000n })] });
    await expect(finalizeInvoice(db, sales, third.id)).resolves.toMatchObject({ status: "finalized" });

    // Off does not look at the limit at all.
    await setCreditLimit(db, ctx, customerId, 0, "off");
    const fourth = await createDraft(db, ctx, { customerId, lines: [line({ unitPriceMinor: 200000n })] });
    await expect(finalizeInvoice(db, ctx, fourth.id)).resolves.toMatchObject({ status: "finalized" });
  });

  test("the statement PDF and workbook come from the same ledger", async () => {
    const { db, ctx, customerId } = await setup("Files Co");
    await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line({ unitPriceMinor: 100000n })] })).id);
    await recordOpeningBalance(db, ctx, customerId, {
      amountMinor: 100000n,
      asOfDate: "2026-01-05",
      reason: "Notebook balance",
    });

    const ledger = await getCustomerLedger(db, ctx, customerId);
    expect(ledger.balanceMinor).toBe("205000");

    const pdf = await customerStatementPdf(db, ctx, customerId);
    expect(Buffer.from(pdf.slice(0, 5)).toString()).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(1000);

    const xlsx = await customerStatementXlsx(db, ctx, customerId);
    expect(Buffer.from(xlsx.slice(0, 2)).toString()).toBe("PK");
    expect(xlsx.length).toBeGreaterThan(1000);
  });
});
