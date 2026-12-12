import { describe, expect, setDefaultTimeout, test } from "bun:test";
import type { InvoiceLineInput } from "../src/domain/invoice";
import { createCreditNote } from "../src/server/credit-notes";
import { getCustomerLedger } from "../src/server/customer-ledger";
import { withTenant, type Db } from "../src/server/db";
import { NotFoundError } from "../src/server/errors";
import { createDraft, finalizeInvoice } from "../src/server/invoices";
import { createPayment, listPaymentMethods } from "../src/server/payments";
import type { PermissionContext } from "../src/server/rbac";
import { freshDatabase } from "./support/db";
import { ownerWithBusiness } from "./support/fixtures";

setDefaultTimeout(30_000);

function line(overrides: Partial<InvoiceLineInput> = {}): InvoiceLineInput {
  return { quantity: "1", unitPriceMinor: 10000n, taxRateBp: 500, taxName: "VAT", ...overrides };
}

type Setup = {
  db: Db;
  ctx: PermissionContext;
  customerId: string;
  otherCustomerId: string;
  methodId: string;
};

async function setup(name: string): Promise<Setup> {
  const { db } = await freshDatabase();
  const owner = await ownerWithBusiness(db, name);
  const ids = await withTenant(db, owner.ctx, async (tx) => {
    const rows = await tx.query<{ id: string }>(
      `insert into customers (business_id, name) values ($1, 'Acme LLC'), ($1, 'Other Buyer') returning id`,
      [owner.businessId],
    );
    return rows.map((row) => row.id);
  });
  const methods = await listPaymentMethods(db, owner.ctx);
  return {
    db,
    ctx: owner.ctx,
    customerId: ids[0]!,
    otherCustomerId: ids[1]!,
    methodId: methods[0]!.id,
  };
}

describe("the customer ledger", () => {
  test("a finalized invoice is a debit and an open balance", async () => {
    const { db, ctx, customerId } = await setup("Ledger Co");
    const invoice = await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line()] })).id);

    const ledger = await getCustomerLedger(db, ctx, customerId);
    expect(ledger.currency).toBe("AED");
    expect(ledger.balanceMinor).toBe("10500");
    expect(ledger.balanceLabel).toBe("AED 105.00");
    expect(ledger.totalDebitMinor).toBe("10500");
    expect(ledger.totalCreditMinor).toBe("0");
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]).toMatchObject({ kind: "invoice", debitMinor: "10500", creditMinor: "0", balanceMinor: "10500" });
    expect(ledger.openInvoices).toHaveLength(1);
    expect(ledger.openInvoices[0]).toMatchObject({ id: invoice.id, number: invoice.number, balanceMinor: "10500" });
    expect(ledger.ageing.map((bucket) => bucket.label)).toEqual(["Current", "1–30 days", "31–60 days", "61–90 days", "Over 90 days"]);
    expect(ledger.ageing.reduce((sum, bucket) => sum + BigInt(bucket.minor), 0n)).toBe(10500n);
    expect(ledger.ageingTotalMinor).toBe("10500");
  });

  test("a payment is a credit and the balance falls", async () => {
    const { db, ctx, customerId, methodId } = await setup("Paid Co");
    const invoice = await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line()] })).id);
    await createPayment(db, ctx, {
      methodId,
      amountMinor: 4000n,
      customerId,
      allocations: [{ invoiceId: invoice.id, amountMinor: 4000n }],
    });

    const ledger = await getCustomerLedger(db, ctx, customerId);
    expect(ledger.balanceMinor).toBe("6500");
    expect(ledger.openInvoices[0]!.balanceMinor).toBe("6500");
    expect(ledger.entries[0]).toMatchObject({ kind: "payment", creditMinor: "4000", balanceMinor: "6500" });
    expect(ledger.entries[0]!.description).toBe("Payment received");
  });

  test("an unallocated payment shows as an account in credit", async () => {
    const { db, ctx, customerId, methodId } = await setup("Advance Co");
    const invoice = await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line()] })).id);
    await createPayment(db, ctx, { methodId, amountMinor: 10500n, customerId, allocations: [{ invoiceId: invoice.id, amountMinor: 10500n }] });
    await createPayment(db, ctx, { methodId, amountMinor: 2500n, customerId });

    const ledger = await getCustomerLedger(db, ctx, customerId);
    expect(ledger.balanceMinor).toBe("-2500");
    expect(ledger.customerCreditMinor).toBe("2500");
    expect(ledger.openInvoices).toHaveLength(0);
    expect(ledger.ageing.every((bucket) => bucket.minor === "0")).toBe(true);
  });

  test("a credit note is a credit that reduces the open balance", async () => {
    const { db, ctx, customerId } = await setup("Credited Co");
    const invoice = await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line()] })).id);
    await createCreditNote(db, ctx, { invoiceId: invoice.id, reason: "One returned", lines: [line({ unitPriceMinor: 4000n })] });

    const ledger = await getCustomerLedger(db, ctx, customerId);
    expect(ledger.balanceMinor).toBe("6300");
    expect(ledger.totalCreditMinor).toBe("4200");
    expect(ledger.entries[0]).toMatchObject({ kind: "credit_note", creditMinor: "4200", balanceMinor: "6300" });
    expect(ledger.openInvoices[0]!.balanceMinor).toBe("6300");
  });

  test("another customer's invoice never appears, and tenant isolation holds", async () => {
    const { db, ctx, customerId, otherCustomerId } = await setup("Scoped Co");
    await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId: otherCustomerId, lines: [line({ unitPriceMinor: 77700n })] })).id);
    const own = await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line()] })).id);

    const ledger = await getCustomerLedger(db, ctx, customerId);
    expect(ledger.balanceMinor).toBe("10500");
    expect(JSON.stringify(ledger.entries)).not.toContain("77700");
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]!.description).toContain(own.number!);

    const other = await ownerWithBusiness(db, "Someone Else Ltd");
    await expect(getCustomerLedger(db, other.ctx, customerId)).rejects.toBeInstanceOf(NotFoundError);
  });
});
