import { describe, expect, setDefaultTimeout, test } from "bun:test";
import type { InvoiceLineInput } from "../src/domain/invoice";
import {
  draftReminder,
  recordOpeningBalance,
  reverseWriteOff,
  writeOffCustomer,
} from "../src/server/customer-ledger-actions";
import { getCustomerLedger } from "../src/server/customer-ledger";
import { withTenant, type Db } from "../src/server/db";
import { ConflictError, NotFoundError, ValidationError } from "../src/server/errors";
import { createDraft, finalizeInvoice } from "../src/server/invoices";
import { reconcileBusiness } from "../src/server/reconciliation";
import type { PermissionContext } from "../src/server/rbac";
import { customerStatementPdf, customerStatementXlsx } from "../src/server/statement-export";
import { freshDatabase } from "./support/db";
import { ownerWithBusiness } from "./support/fixtures";

setDefaultTimeout(60_000);

function line(overrides: Partial<InvoiceLineInput> = {}): InvoiceLineInput {
  return { quantity: "1", unitPriceMinor: 10000n, taxRateBp: 500, taxName: "VAT", ...overrides };
}

type Setup = { db: Db; ctx: PermissionContext; customerId: string };

async function setup(name: string): Promise<Setup> {
  const { db } = await freshDatabase();
  const owner = await ownerWithBusiness(db, name);
  const rows = await withTenant(db, owner.ctx, (tx) =>
    tx.query<{ id: string }>(`insert into customers (business_id, name, email) values ($1, 'Acme LLC', 'acme@example.test') returning id`, [
      owner.businessId,
    ]),
  );
  return { db, ctx: owner.ctx, customerId: rows[0]!.id };
}

async function setCreditLimit(db: Db, ctx: PermissionContext, customerId: string, limit: number, mode: "off" | "warn" | "block") {
  await withTenant(db, ctx, async (tx) => {
    await tx.query(`update customers set credit_limit_minor = $3 where business_id = $1 and id = $2`, [ctx.businessId, customerId, limit]);
    await tx.query(`update businesses set credit_limit_mode = $2 where id = $1`, [ctx.businessId, mode]);
  });
}

describe("opening balances", () => {
  test("post a dated, balanced entry and show in the statement and the ageing", async () => {
    const { db, ctx, customerId } = await setup("Opening Co");

    await recordOpeningBalance(db, ctx, customerId, {
      amountMinor: 50000n,
      asOfDate: "2026-01-10",
      reason: "Balance carried from the 2025 notebook",
    });

    const ledger = await getCustomerLedger(db, ctx, customerId);
    expect(ledger.balanceMinor).toBe("50000");
    expect(ledger.ageingTotalMinor).toBe("50000");
    expect(ledger.ageing.reduce((sum, bucket) => sum + BigInt(bucket.minor), 0n)).toBe(50000n);
    expect(ledger.entries[0]).toMatchObject({ kind: "opening_balance", debitMinor: "50000", balanceMinor: "50000" });

    const journal = await withTenant(db, ctx, (tx) =>
      tx.query<{ debit: string; credit: string; source_type: string }>(
        `select sum(l.debit_minor)::text as debit, sum(l.credit_minor)::text as credit, e.source_type
           from journal_entries e join journal_lines l on l.business_id = e.business_id and l.entry_id = e.id
          where e.business_id = $1 and e.source_type = 'customer_opening_balance'
          group by e.source_type`,
        [ctx.businessId],
      ),
    );
    expect(journal[0]).toMatchObject({ debit: "50000", credit: "50000", source_type: "customer_opening_balance" });

    const report = await reconcileBusiness(db, ctx);
    expect(report.problems).toEqual([]);
    expect(report.receivableMinor).toBe("50000");
    expect(report.openingBalanceMinor).toBe("50000");

    // The same key never posts twice.
    const again = await recordOpeningBalance(db, ctx, customerId, {
      amountMinor: 50000n,
      asOfDate: "2026-01-10",
      reason: "Balance carried from the 2025 notebook",
      idempotencyKey: "opening-1",
    });
    const repeat = await recordOpeningBalance(db, ctx, customerId, {
      amountMinor: 50000n,
      asOfDate: "2026-01-10",
      reason: "Balance carried from the 2025 notebook",
      idempotencyKey: "opening-1",
    });
    expect(repeat.id).toBe(again.id);
    expect((await getCustomerLedger(db, ctx, customerId)).balanceMinor).toBe("100000");
  });

  test("needs a reason and a real date", async () => {
    const { db, ctx, customerId } = await setup("Strict Co");
    await expect(
      recordOpeningBalance(db, ctx, customerId, { amountMinor: 100n, asOfDate: "2026-01-01", reason: "x" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      recordOpeningBalance(db, ctx, customerId, { amountMinor: 100n, asOfDate: "01/01/2026", reason: "Carried over" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      recordOpeningBalance(db, ctx, customerId, { amountMinor: 0n, asOfDate: "2026-01-01", reason: "Carried over" }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("bad-debt write-offs", () => {
  test("reduce the balance, post to bad debts, and reverse only by a linked row", async () => {
    const { db, ctx, customerId } = await setup("Bad Debt Co");
    await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line({ unitPriceMinor: 20000n })] })).id);

    const writeOff = await writeOffCustomer(db, ctx, customerId, {
      amountMinor: 21000n,
      writtenOffOn: "2026-02-01",
      reason: "Customer has closed and cannot be reached",
    });

    let ledger = await getCustomerLedger(db, ctx, customerId);
    expect(ledger.balanceMinor).toBe("0");
    expect(ledger.ageingTotalMinor).toBe("0");
    expect(ledger.openInvoices).toHaveLength(0);
    const writtenOff = ledger.entries.find((entry) => entry.kind === "write_off");
    expect(writtenOff).toMatchObject({ creditMinor: "21000" });

    let report = await reconcileBusiness(db, ctx);
    expect(report.problems).toEqual([]);
    expect(report.writeOffMinor).toBe("21000");
    expect(report.receivableMinor).toBe("0");

    // Append-only in the database, not only in the service: the app role holds
    // no update or delete grant on either ledger document.
    const grants = await withTenant(db, ctx, (tx) =>
      tx.query<{ can_update: boolean; can_delete: boolean }>(
        `select has_table_privilege('customer_write_offs', 'UPDATE') as can_update,
                has_table_privilege('customer_write_offs', 'DELETE') as can_delete,
                has_table_privilege('customer_opening_balances', 'UPDATE') as openings_update`,
        [],
      ),
    );
    expect(grants[0]).toMatchObject({ can_update: false, can_delete: false });
    void writeOff;

    const reversal = await reverseWriteOff(db, ctx, customerId, writeOff.id, {
      writtenOffOn: "2026-03-01",
      reason: "The customer paid after all",
    });
    ledger = await getCustomerLedger(db, ctx, customerId);
    expect(ledger.balanceMinor).toBe("21000");
    expect(ledger.ageingTotalMinor).toBe("21000");
    const reversed = ledger.entries.find((entry) => entry.kind === "write_off_reversal");
    expect(reversed).toMatchObject({ debitMinor: "21000" });
    expect(reversal.amountMinor).toBe("21000");

    report = await reconcileBusiness(db, ctx);
    expect(report.problems).toEqual([]);
    expect(report.writeOffMinor).toBe("0");

    await expect(
      reverseWriteOff(db, ctx, customerId, writeOff.id, { writtenOffOn: "2026-03-02", reason: "Again" }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      reverseWriteOff(db, ctx, customerId, reversal.id, { writtenOffOn: "2026-03-02", reason: "Reversing a reversal" }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  test("cannot exceed what is owed, and tenant isolation holds", async () => {
    const { db, ctx, customerId } = await setup("Limited Co");
    await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line()] })).id);

    await expect(
      writeOffCustomer(db, ctx, customerId, { amountMinor: 99999n, writtenOffOn: "2026-02-01", reason: "Too much" }),
    ).rejects.toBeInstanceOf(ConflictError);

    const other = await ownerWithBusiness(db, "Other Books Ltd");
    await expect(
      writeOffCustomer(db, other.ctx, customerId, { amountMinor: 100n, writtenOffOn: "2026-02-01", reason: "Not mine" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(getCustomerLedger(db, other.ctx, customerId)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("credit limit at finalization", () => {
  test("block refuses, an owner override is audited, and a warning still finalizes", async () => {
    const { db, ctx, customerId } = await setup("Limit Co");
    await setCreditLimit(db, ctx, customerId, 10000, "block");
    const draft = await createDraft(db, ctx, { customerId, lines: [line()] });

    await expect(finalizeInvoice(db, ctx, draft.id)).rejects.toBeInstanceOf(ConflictError);
    const finalized = await finalizeInvoice(db, ctx, draft.id, undefined, { overrideCreditLimit: true });
    expect(finalized.status).toBe("finalized");

    const audit = await withTenant(db, ctx, (tx) =>
      tx.query<{ action: string }>(
        `select action from audit_log where business_id = $1 and entity_id = $2 order by created_at`,
        [ctx.businessId, draft.id],
      ),
    );
    expect(audit.map((row) => row.action)).toContain("invoice.credit_limit.override");

    // A salesperson does not hold the override permission, even with the flag.
    const draft2 = await createDraft(db, ctx, { customerId, lines: [line()] });
    const sales = { ...ctx, role: "sales" as const };
    await expect(finalizeInvoice(db, sales, draft2.id, undefined, { overrideCreditLimit: true })).rejects.toBeInstanceOf(
      ConflictError,
    );

    await setCreditLimit(db, ctx, customerId, 10000, "warn");
    const draft3 = await createDraft(db, ctx, { customerId, lines: [line()] });
    await expect(finalizeInvoice(db, sales, draft3.id)).resolves.toMatchObject({ status: "finalized" });
  });
});

describe("statement files and reminders", () => {
  test("the PDF and the workbook both render from the same ledger", async () => {
    const { db, ctx, customerId } = await setup("Files Co");
    await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line()] })).id);
    await recordOpeningBalance(db, ctx, customerId, {
      amountMinor: 15000n,
      asOfDate: "2026-01-01",
      reason: "Notebook balance",
    });

    const pdf = await customerStatementPdf(db, ctx, customerId);
    expect(Buffer.from(pdf.slice(0, 5)).toString()).toBe("%PDF-");
    const xlsx = await customerStatementXlsx(db, ctx, customerId);
    expect(Buffer.from(xlsx.slice(0, 2)).toString()).toBe("PK");
  });

  test("a reminder is a draft: WhatsApp link and a queued email, never a send", async () => {
    const { db, ctx, customerId } = await setup("Reminder Co");
    await finalizeInvoice(db, ctx, (await createDraft(db, ctx, { customerId, lines: [line()] })).id);

    const whatsapp = await draftReminder(db, ctx, customerId, { channel: "whatsapp" });
    expect(whatsapp.whatsappUrl.startsWith("https://wa.me/")).toBe(true);
    expect(whatsapp.whatsappUrl).toContain("105");
    expect(whatsapp.emailQueued).toBe(false);

    const email = await draftReminder(db, ctx, customerId, { channel: "email" });
    expect(email.emailQueued).toBe(true);
    const queued = await withTenant(db, ctx, (tx) =>
      tx.query<{ template: string; to_address: string }>(
        `select template, to_address from email_queue order by created_at desc limit 1`,
        [],
      ),
    );
    expect(queued[0]).toMatchObject({ template: "reminder", to_address: "acme@example.test" });
  });
});
