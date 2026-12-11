import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { formatDocumentNumber, invoiceStatus, invoiceTotals, type InvoiceLineInput } from "../src/domain/invoice";
import { formatMoney, parseMoney } from "../src/domain/money";
import { createCreditNote } from "../src/server/credit-notes";
import { creditNotePdf, invoicePdf, publicInvoicePdf } from "../src/server/documents";
import { withTenant, type Db } from "../src/server/db";
import { ConflictError, NotFoundError, ValidationError } from "../src/server/errors";
import { publicRateLimit, publicTokenKey, resetPublicRateLimit } from "../src/server/public-rate-limit";
import {
  createDraft,
  createPublicLink,
  finalizeInvoice,
  getInvoice,
  listInvoices,
  publicInvoice,
  publicLinkActive,
  revokePublicLink,
  updateDraft,
} from "../src/server/invoices";
import { loadTrialBalance } from "../src/server/ledger";
import { createPayment, listPaymentMethods, reversePayment } from "../src/server/payments";
import { assertReconciled, reconcileBusiness } from "../src/server/reconciliation";
import type { PermissionContext } from "../src/server/rbac";
import { freshDatabase } from "./support/db";
import { ownerWithBusiness } from "./support/fixtures";

setDefaultTimeout(30_000);

const YEAR = new Date().toISOString().slice(0, 4);

function line(overrides: Partial<InvoiceLineInput> = {}): InvoiceLineInput {
  return { quantity: "1", unitPriceMinor: 10000n, taxRateBp: 500, taxName: "VAT", ...overrides };
}

type Setup = {
  db: Db;
  ctx: PermissionContext;
  businessId: string;
  customerId: string;
  methodId: string;
};

async function setup(name: string): Promise<Setup> {
  const { db } = await freshDatabase();
  const owner = await ownerWithBusiness(db, name);
  const customerId = await withTenant(db, owner.ctx, async (tx) => {
    const rows = await tx.query<{ id: string }>(
      `insert into customers (business_id, name, phone) values ($1, $2, $3) returning id`,
      [owner.businessId, "Acme LLC", "0500000000"],
    );
    return rows[0]!.id;
  });
  const methods = await listPaymentMethods(db, owner.ctx);
  return { db, ctx: owner.ctx, businessId: owner.businessId, customerId, methodId: methods[0]!.id };
}

describe("invoice arithmetic", () => {
  test("tax-exclusive and tax-inclusive prices give the same net and tax", () => {
    const exclusive = invoiceTotals("AED", [line({ quantity: "2" })]);
    expect(exclusive.netMinor).toBe(20000n);
    expect(exclusive.taxMinor).toBe(1000n);
    expect(exclusive.totalMinor).toBe(21000n);

    const inclusive = invoiceTotals("AED", [line({ unitPriceMinor: 10500n, taxInclusive: true })]);
    expect(inclusive.netMinor).toBe(10000n);
    expect(inclusive.taxMinor).toBe(500n);
    expect(inclusive.totalMinor).toBe(10500n);
  });

  test("several rates keep net + tax = gross, and the footer groups by rate", () => {
    const totals = invoiceTotals("AED", [
      line({ taxRateBp: 500, quantity: "2" }),
      line({ taxRateBp: 0, unitPriceMinor: 3333n, quantity: "3" }),
      line({ taxRateBp: 1500, unitPriceMinor: 999n, quantity: "7" }),
    ]);
    expect(totals.netMinor + totals.taxMinor).toBe(totals.totalMinor);
    expect(totals.taxes.reduce((sum, entry) => sum + entry.taxMinor, 0n)).toBe(totals.taxMinor);
    expect(totals.taxes.map((entry) => entry.rateBp)).toEqual([1500, 500, 0]);
  });

  test("0-, 2- and 3-decimal currencies round to their own minor unit", () => {
    expect(formatMoney(parseMoney("1,250", "JPY"), "JPY")).toBe("1,250");
    expect(formatMoney(parseMoney("1234.5678", "AED"), "AED")).toBe("1,234.57");
    expect(formatMoney(parseMoney("1.2345", "KWD"), "KWD")).toBe("1.235");

    const kwd = invoiceTotals("KWD", [line({ unitPriceMinor: 1234n, quantity: "3", taxRateBp: 500 })]);
    expect(kwd.netMinor + kwd.taxMinor).toBe(kwd.totalMinor);

    const jpy = invoiceTotals("JPY", [line({ unitPriceMinor: 1000n, quantity: "1", taxRateBp: 1000 })]);
    expect(jpy.taxMinor).toBe(100n);
    expect(jpy.totalMinor).toBe(1100n);
  });

  test("a document discount is allocated exactly and tax follows the final net", () => {
    const totals = invoiceTotals(
      "AED",
      [line({ quantity: "1", taxRateBp: 500 }), line({ quantity: "1" }), line({ unitPriceMinor: 3333n, quantity: "1" })],
      { minor: 1000n },
    );
    expect(totals.discountMinor).toBe(1000n);
    expect(totals.netMinor + totals.taxMinor).toBe(totals.totalMinor);
    expect(totals.subtotalMinor - totals.discountMinor).toBe(totals.netMinor);
  });

  test("numbers fill the format and status is derived, never stored", () => {
    expect(formatDocumentNumber("INV-{YYYY}-{SEQ:5}", "2026-12-11", 7n)).toBe("INV-2026-00007");
    expect(formatDocumentNumber("{SERIES}/{YY}/{MM}/{SEQ:3}", "2026-01-02", 1n, "CN")).toBe("CN/26/01/001");

    const base = {
      finalizedAt: "2026-01-01T00:00:00Z",
      issueDate: "2026-01-01",
      dueDate: "2026-01-31",
      totalMinor: 10000n,
      paidMinor: 0n,
      creditedMinor: 0n,
      voided: false,
    };
    expect(invoiceStatus({ ...base, finalizedAt: null }, "2026-02-01")).toBe("draft");
    expect(invoiceStatus(base, "2026-01-10")).toBe("finalized");
    expect(invoiceStatus({ ...base, paidMinor: 3000n }, "2026-01-10")).toBe("partly_paid");
    expect(invoiceStatus({ ...base, paidMinor: 10000n }, "2026-02-01")).toBe("paid");
    expect(invoiceStatus(base, "2026-02-01")).toBe("overdue");
    expect(invoiceStatus({ ...base, creditedMinor: 10000n }, "2026-01-10")).toBe("credited");
    expect(invoiceStatus({ ...base, voided: true }, "2026-01-10")).toBe("voided");
  });
});

describe("drafts, numbering and the immutability of a finalized invoice", () => {
  test("a draft has no number; finalizing gives the next number and posts once", async () => {
    const { db, ctx, customerId } = await setup("Numbering Co");
    const draft = await createDraft(db, ctx, { customerId, lines: [line({ quantity: "2" })] });
    expect(draft.number).toBeNull();
    expect(draft.status).toBe("draft");

    const first = await finalizeInvoice(db, ctx, draft.id);
    expect(first.number).toBe(`INV-${YEAR}-00001`);
    expect(first.status).toBe("finalized");
    expect(first.journalEntryId).not.toBeNull();

    const replay = await finalizeInvoice(db, ctx, draft.id);
    expect(replay.number).toBe(first.number);

    const second = await createDraft(db, ctx, { customerId, lines: [line()] });
    const finalized = await finalizeInvoice(db, ctx, second.id);
    expect(finalized.number).toBe(`INV-${YEAR}-00002`);

    const entries = await withTenant(db, ctx, (tx) =>
      tx.query<{ count: string }>(
        `select count(*)::text as count from journal_entries where business_id = $1 and source_type = 'invoice'`,
        [ctx.businessId],
      ),
    );
    expect(entries[0]!.count).toBe("2");
    expect((await loadTrialBalance(db, ctx)).reduce((sum, row) => sum + BigInt(row.debitMinor) - BigInt(row.creditMinor), 0n)).toBe(0n);
  });

  test("the database refuses an edit or a delete of a finalized invoice", async () => {
    const { db, ctx, customerId } = await setup("Locked Co");
    const draft = await createDraft(db, ctx, { customerId, lines: [line()] });
    const invoice = await finalizeInvoice(db, ctx, draft.id);

    await expect(
      withTenant(db, ctx, (tx) => tx.query(`update invoices set notes = 'changed' where id = $1`, [invoice.id])),
    ).rejects.toThrow(/cannot be edited/);
    await expect(
      withTenant(db, ctx, (tx) => tx.query(`delete from invoices where id = $1`, [invoice.id])),
    ).rejects.toThrow(/cannot be deleted/);
    await expect(
      withTenant(db, ctx, (tx) => tx.query(`update invoice_lines set description = 'x' where invoice_id = $1`, [invoice.id])),
    ).rejects.toThrow(/cannot change/);

    const unchanged = await getInvoice(db, ctx, invoice.id);
    expect(unchanged.notes).toBe("");
  });

  test("a draft can be edited, and an edit that breaks the totals blocks finalize", async () => {
    const { db, ctx, customerId } = await setup("Draft Edit Co");
    const draft = await createDraft(db, ctx, { customerId, lines: [line()] });
    const edited = await updateDraft(db, ctx, draft.id, { customerId, lines: [line({ quantity: "3" })] });
    expect(edited.totalMinor).toBe("31500");

    // A tampered line is caught before a number is spent.
    await withTenant(db, ctx, (tx) =>
      tx.query(`update invoice_lines set net_minor = 1 where invoice_id = $1`, [draft.id]),
    );
    await expect(finalizeInvoice(db, ctx, draft.id)).rejects.toBeInstanceOf(ConflictError);
    expect((await listInvoices(db, ctx)).length).toBe(1);
  });

  test("idempotency keys make a retried create and a retried finalize replay", async () => {
    const { db, ctx, customerId } = await setup("Idempotent Co");
    const a = await createDraft(db, ctx, { customerId, lines: [line()], idempotencyKey: "sale-1" });
    const b = await createDraft(db, ctx, { customerId, lines: [line()], idempotencyKey: "sale-1" });
    expect(b.id).toBe(a.id);

    const finalized = await finalizeInvoice(db, ctx, a.id);
    const again = await finalizeInvoice(db, ctx, a.id);
    expect(again.number).toBe(finalized.number);
  });

  test("concurrent finalize calls take two different, gapless numbers", async () => {
    const { db, ctx, customerId } = await setup("Race Co");
    const one = await createDraft(db, ctx, { customerId, lines: [line()] });
    const two = await createDraft(db, ctx, { customerId, lines: [line()] });

    const [first, second] = await Promise.all([
      finalizeInvoice(db, ctx, one.id),
      finalizeInvoice(db, ctx, two.id),
    ]);
    expect(new Set([first.number, second.number]).size).toBe(2);
    expect([first.number, second.number].sort()).toEqual([`INV-${YEAR}-00001`, `INV-${YEAR}-00002`]);
  });
});

describe("payments, advances and reversals", () => {
  test("a partial payment, an overpayment refused and a reversal", async () => {
    const { db, ctx, customerId, methodId } = await setup("Payment Co");
    const invoice = await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line()] })).id);
    expect(invoice.totalMinor).toBe("10500");

    const part = await createPayment(db, ctx, {
      methodId,
      amountMinor: 3000n,
      reference: "TRX-1",
      allocations: [{ invoiceId: invoice.id, amountMinor: 3000n }],
    });
    expect(part.unappliedMinor).toBe("0");

    const afterPart = await getInvoice(db, ctx, invoice.id);
    expect(afterPart.status).toBe("partly_paid");
    expect(afterPart.balanceMinor).toBe("7500");

    await expect(
      createPayment(db, ctx, { methodId, amountMinor: 8000n, allocations: [{ invoiceId: invoice.id, amountMinor: 8000n }] }),
    ).rejects.toBeInstanceOf(ConflictError);

    await expect(
      createPayment(db, ctx, { methodId, amountMinor: 10500n, allocations: [{ invoiceId: invoice.id, amountMinor: 10500n }] }),
    ).rejects.toBeInstanceOf(ConflictError);

    const reversal = await reversePayment(db, ctx, part.id, { reason: "Wrong amount" });
    expect(reversal.reversesPaymentId).toBe(part.id);
    const restored = await getInvoice(db, ctx, invoice.id);
    expect(restored.paidMinor).toBe("0");
    expect(restored.balanceMinor).toBe("10500");

    await expect(reversePayment(db, ctx, part.id)).rejects.toBeInstanceOf(ConflictError);
    await assertReconciled(db, ctx);
  });

  test("a payment with no invoice is an advance on the customer-credit account", async () => {
    const { db, ctx, methodId } = await setup("Advance Co");
    const advance = await createPayment(db, ctx, { methodId, amountMinor: 5000n, reference: "ADV-9" });
    expect(advance.unappliedMinor).toBe("5000");

    const report = await assertReconciled(db, ctx);
    expect(report.customerCreditMinor).toBe("5000");
    expect(report.receivableMinor).toBe("0");
  });

  test("two payments cannot overpay the same invoice from two tabs", async () => {
    const { db, ctx, customerId, methodId } = await setup("Two Tabs Co");
    const invoice = await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line()] })).id);

    const results = await Promise.allSettled([
      createPayment(db, ctx, { methodId, amountMinor: 8000n, allocations: [{ invoiceId: invoice.id, amountMinor: 8000n }] }),
      createPayment(db, ctx, { methodId, amountMinor: 8000n, allocations: [{ invoiceId: invoice.id, amountMinor: 8000n }] }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled").length).toBe(1);
    const after = await getInvoice(db, ctx, invoice.id);
    expect(BigInt(after.paidMinor)).toBe(8000n);
    await assertReconciled(db, ctx);
  });

  test("the same payment intent with one key is recorded once", async () => {
    const { db, ctx, methodId } = await setup("Payment Key Co");
    const first = await createPayment(db, ctx, { methodId, amountMinor: 1000n, idempotencyKey: "pay-1" });
    const second = await createPayment(db, ctx, { methodId, amountMinor: 1000n, idempotencyKey: "pay-1" });
    expect(second.id).toBe(first.id);
    await assertReconciled(db, ctx);
  });
});

describe("credit notes", () => {
  test("a credit note reduces the balance and has its own sequence", async () => {
    const { db, ctx, customerId } = await setup("Credit Co");
    const invoice = await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line()] })).id);

    const note = await createCreditNote(db, ctx, {
      invoiceId: invoice.id,
      reason: "Damaged item",
      lines: [line({ unitPriceMinor: 4000n })],
    });
    expect(note.number).toBe(`CN-${YEAR}-00001`);
    expect(note.totalMinor).toBe("4200");
    expect(note.appliedToInvoiceMinor).toBe("4200");
    expect(note.toCustomerCreditMinor).toBe("0");

    const after = await getInvoice(db, ctx, invoice.id);
    expect(after.creditedMinor).toBe("4200");
    expect(after.balanceMinor).toBe("6300");
    expect(after.status).toBe("partly_paid");

    await expect(
      createCreditNote(db, ctx, { invoiceId: invoice.id, reason: "Too much", lines: [line({ unitPriceMinor: 7000n })] }),
    ).rejects.toBeInstanceOf(ConflictError);
    await assertReconciled(db, ctx);
  });

  test("a credit above the outstanding balance becomes a customer credit", async () => {
    const { db, ctx, customerId, methodId } = await setup("Overcredit Co");
    const invoice = await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line()] })).id);
    await createPayment(db, ctx, { methodId, amountMinor: 10500n, allocations: [{ invoiceId: invoice.id, amountMinor: 10500n }] });

    const note = await createCreditNote(db, ctx, {
      invoiceId: invoice.id,
      reason: "Returned after payment",
      lines: [line({ unitPriceMinor: 4000n })],
    });
    expect(note.appliedToInvoiceMinor).toBe("0");
    expect(note.toCustomerCreditMinor).toBe("4200");

    const after = await getInvoice(db, ctx, invoice.id);
    expect(after.balanceMinor).toBe("0");
    const report = await assertReconciled(db, ctx);
    expect(report.customerCreditMinor).toBe("4200");
  });

  test("a credit note that voids the invoice leaves it void, not deleted", async () => {
    const { db, ctx, customerId } = await setup("Void Co");
    const invoice = await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line()] })).id);
    await createCreditNote(db, ctx, {
      invoiceId: invoice.id,
      reason: "Invoice issued in error",
      lines: [line()],
      voidsInvoice: true,
    });
    const after = await getInvoice(db, ctx, invoice.id);
    expect(after.status).toBe("voided");
    expect(after.voided).toBe(true);
    await assertReconciled(db, ctx);
  });
});

describe("reconciliation fails loudly when the books and the documents disagree", () => {
  test("every sale, payment and credit note keeps the four checks at zero", async () => {
    const { db, ctx, customerId, methodId } = await setup("Reconcile Co");
    const invoice = await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line()] })).id);
    await createPayment(db, ctx, { methodId, amountMinor: 4000n, allocations: [{ invoiceId: invoice.id, amountMinor: 4000n }] });
    await createCreditNote(db, ctx, { invoiceId: invoice.id, reason: "Small credit", lines: [line({ unitPriceMinor: 1000n })] });

    const report = await reconcileBusiness(db, ctx);
    expect(report.problems).toEqual([]);
    expect(report.receivableMinor).toBe(report.openInvoiceMinor);
    expect(report.taxPayableMinor).toBe(report.invoiceTaxMinor);
  });

  test("an invoice written without its journal entry is reported", async () => {
    const { db, ctx, customerId } = await setup("Corrupt Co");
    await withTenant(db, ctx, (tx) =>
      tx.query(
        `insert into invoices (business_id, number, issue_date, subtotal_minor, net_minor, tax_minor,
                               total_minor, currency, finalized_at, series)
         values ($1, 'INV-X-1', current_date, 10000, 10000, 500, 10500, 'AED', now(), 'INV')`,
        [ctx.businessId],
      ),
    );
    const report = await reconcileBusiness(db, ctx);
    expect(report.problems.length).toBeGreaterThan(0);
    expect(report.problems.join(" ")).toMatch(/Receivable/);
    await expect(assertReconciled(db, ctx)).rejects.toThrow(/does not reconcile/);
  });
});

describe("tenant isolation and public links", () => {
  test("another business cannot read an invoice, even with its id", async () => {
    const { db, ctx, customerId } = await setup("Tenant A");
    const invoice = await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line()] })).id);

    const other = await ownerWithBusiness(db, "Tenant B");
    await expect(getInvoice(db, other.ctx, invoice.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await listInvoices(db, other.ctx)).toEqual([]);
  });

  test("a public link shows one invoice and stops when revoked", async () => {
    const { db, ctx, customerId } = await setup("Public Co");
    const invoice = await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line()] })).id);

    const link = await createPublicLink(db, ctx, invoice.id);
    expect(link.path).toBe(`/i/${link.token}`);

    const shared = await publicInvoice(db, link.token);
    expect(shared.number).toBe(invoice.number);
    expect(shared.business.name).toBe("Public Co");
    expect(shared.lines.length).toBe(1);
    expect(shared.totalsLabel.total).toBe(formatMoney(10500n, "AED"));

    await revokePublicLink(db, ctx, invoice.id);
    await expect(publicInvoice(db, link.token)).rejects.toBeInstanceOf(NotFoundError);
  });

  test("a public link exposes only its own invoice and no business-wide data", async () => {
    const { db, ctx, customerId } = await setup("Scoped Co");
    const first = await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line()] })).id);

    // A second invoice for another customer in the same business.
    const otherCustomer = await withTenant(db, ctx, async (tx) => {
      const rows = await tx.query<{ id: string }>(
        `insert into customers (business_id, name) values ($1, 'Other Customer Ltd') returning id`,
        [ctx.businessId],
      );
      return rows[0]!.id;
    });
    const second = await finalizeInvoice(
      db,
      ctx,
      (await createDraft(db, ctx, { customerId: otherCustomer, lines: [line({ unitPriceMinor: 77700n })] })).id,
    );

    const link = await createPublicLink(db, ctx, first.id);
    const shared = await publicInvoice(db, link.token);
    const payload = JSON.stringify(shared);

    expect(shared.number).toBe(first.number);
    expect(payload).not.toContain(second.number!);
    expect(payload).not.toContain("Other Customer Ltd");
    expect(payload).not.toContain("77700");

    // The shape is one document: lines and tax buckets, no collections.
    const keys = Object.keys(shared).sort();
    expect(keys).not.toContain("invoices");
    expect(keys).not.toContain("customers");
    expect(keys).not.toContain("journal");
    expect(keys).not.toContain("payments");
    expect(shared.lines.every((entry) => entry.productId === null || typeof entry.productId === "string")).toBe(true);
  });

  test("a public link can expire, and an expired link stops", async () => {
    const { db, ctx, customerId } = await setup("Expiring Co");
    const invoice = await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line()] })).id);

    const link = await createPublicLink(db, ctx, invoice.id, 7);
    expect(link.expiresAt).toBeString();
    const expiresInDays = (new Date(link.expiresAt!).getTime() - Date.now()) / 86_400_000;
    expect(expiresInDays).toBeGreaterThan(6.9);
    expect(expiresInDays).toBeLessThan(7.1);
    await expect(publicInvoice(db, link.token)).resolves.toMatchObject({ number: invoice.number });

    // The database refuses edits to a finalized invoice, so the rule is tested
    // directly: revoked, expired, and open.
    expect(publicLinkActive({ revokedAt: null, expiresAt: link.expiresAt })).toBe(true);
    expect(publicLinkActive({ revokedAt: null, expiresAt: new Date(Date.now() - 1000).toISOString() })).toBe(false);
    expect(publicLinkActive({ revokedAt: new Date().toISOString(), expiresAt: null })).toBe(false);
    expect(publicLinkActive({ revokedAt: null, expiresAt: null })).toBe(true);

    await expect(createPublicLink(db, ctx, invoice.id, 0)).rejects.toBeInstanceOf(ValidationError);
    await expect(createPublicLink(db, ctx, invoice.id, 400)).rejects.toBeInstanceOf(ValidationError);
  });

  test("the public token route is rate limited per token", () => {
    resetPublicRateLimit();
    const key = publicTokenKey("a-token-that-is-long-enough-1234567890");
    expect(publicRateLimit(key, 3, 60)).toEqual({ ok: true });
    expect(publicRateLimit(key, 3, 60).ok).toBe(true);
    expect(publicRateLimit(key, 3, 60).ok).toBe(true);
    const denied = publicRateLimit(key, 3, 60);
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.retryAfterSeconds).toBeGreaterThan(0);

    // A different token has its own budget.
    expect(publicRateLimit(publicTokenKey("another-token-that-is-long-enough-0987654321"), 3, 60).ok).toBe(true);
    resetPublicRateLimit();
  });

  test("a PDF is produced for A4 and for the narrow receipt", async () => {
    const { db, ctx, customerId } = await setup("PDF Co");
    const invoice = await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line({ quantity: "2" })] })).id);

    const header = (bytes: Uint8Array) => new TextDecoder().decode(bytes.slice(0, 5));
    const a4 = await invoicePdf(db, ctx, invoice.id, "a4");
    const receipt = await invoicePdf(db, ctx, invoice.id, "receipt");
    expect(header(a4)).toBe("%PDF-");
    expect(header(receipt)).toBe("%PDF-");
    expect(a4.length).toBeGreaterThan(1000);
    expect(receipt.length).toBeGreaterThan(600);

    const note = await createCreditNote(db, ctx, {
      invoiceId: invoice.id,
      reason: "Damaged box",
      lines: [line({ unitPriceMinor: 1000n })],
    });
    expect(header(await creditNotePdf(db, ctx, note.id, "a4"))).toBe("%PDF-");

    const link = await createPublicLink(db, ctx, invoice.id);
    expect(header(await publicInvoicePdf(db, link.token, "a4"))).toBe("%PDF-");
  });

  test("a draft cannot be shared and a revoked link cannot be revoked twice", async () => {
    const { db, ctx, customerId } = await setup("Link Rules Co");
    const draft = await createDraft(db, ctx, { customerId, lines: [line()] });
    await expect(createPublicLink(db, ctx, draft.id)).rejects.toBeInstanceOf(ConflictError);

    await finalizeInvoice(db, ctx, draft.id);
    await createPublicLink(db, ctx, draft.id);
    await revokePublicLink(db, ctx, draft.id);
    await expect(revokePublicLink(db, ctx, draft.id)).rejects.toBeInstanceOf(NotFoundError);
  });
});
