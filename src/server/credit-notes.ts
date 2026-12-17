/**
 * Credit notes: the only way to correct a finalized invoice.
 *
 * A credit note has its own gapless number, cannot be edited, and cannot exceed
 * what the invoice has not credited yet. The part that covers the invoice's
 * remaining balance reduces what the customer owes; anything above that
 * becomes a customer credit on account 2200, so the customer is never
 * over-refunded by accident.
 */

import { invoiceTotals, type InvoiceLineInput } from "@/domain/invoice";
import { recordAudit } from "./audit";
import { withTenant, type Db, type Tx } from "./db";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { lineBase } from "@/domain/money";
import { assertDate, businessSettings, cogsAccounts, localToday, nextDocumentNumber, resolveProductCosts } from "./invoices";
import { postEntryInTx, type PostLine } from "./ledger";
import type { PermissionContext } from "./rbac";

export type CreditNoteInput = {
  invoiceId: string;
  issueDate?: string;
  reason: string;
  lines: InvoiceLineInput[];
  voidsInvoice?: boolean;
  idempotencyKey?: string;
};

export type CreditNoteDetail = {
  id: string;
  number: string;
  series: string;
  invoiceId: string;
  invoiceNumber: string | null;
  issueDate: string;
  reason: string;
  currency: string;
  subtotalMinor: string;
  discountMinor: string;
  netMinor: string;
  taxMinor: string;
  totalMinor: string;
  appliedToInvoiceMinor: string;
  toCustomerCreditMinor: string;
  voidsInvoice: boolean;
  journalEntryId: string | null;
  lines: {
    description: string;
    quantity: string;
    unitPriceMinor: string;
    discountMinor: string;
    netMinor: string;
    taxRateBp: number;
    taxName: string;
    taxMinor: string;
    totalMinor: string;
  }[];
};

type CreditNoteRow = {
  id: string;
  number: string;
  series: string;
  invoice_id: string;
  issue_date: string | Date;
  reason: string;
  subtotal_minor: string;
  discount_minor: string;
  net_minor: string;
  tax_minor: string;
  total_minor: string;
  currency: string;
  voids_invoice: boolean;
  applied_to_invoice_minor: string;
  to_customer_credit_minor: string;
  journal_entry_id: string | null;
};

type CreditLineRow = {
  description: string;
  quantity: string;
  unit_price_minor: string;
  discount_minor: string;
  net_minor: string;
  tax_rate_bp: number;
  tax_name: string;
  tax_minor: string;
  line_total_minor: string;
};

function isoDate(value: string | Date): string {
  if (typeof value === "string") return value.slice(0, 10);
  const useUtc = value.getUTCHours() === 0 && value.getUTCMinutes() === 0 && value.getUTCSeconds() === 0 && value.getUTCMilliseconds() === 0;
  const year = useUtc ? value.getUTCFullYear() : value.getFullYear();
  const month = String((useUtc ? value.getUTCMonth() : value.getMonth()) + 1).padStart(2, "0");
  const day = String(useUtc ? value.getUTCDate() : value.getDate()).padStart(2, "0");
  return `${String(year).padStart(4, "0")}-${month}-${day}`;
}

export async function createCreditNote(
  db: Db,
  context: PermissionContext,
  input: CreditNoteInput,
): Promise<CreditNoteDetail> {
  const reason = input.reason?.trim() ?? "";
  if (reason.length < 1 || reason.length > 200) throw new ValidationError("Give a reason of 1–200 characters");
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new ValidationError("A credit note needs at least one line");
  }

  return withTenant(db, context, async (tx) => {
    const key = input.idempotencyKey?.trim() || null;
    if (key) {
      const existing = await tx.query<{ id: string }>(
        `select id from credit_notes where business_id = $1 and idempotency_key = $2`,
        [context.businessId, key],
      );
      if (existing[0]) return getCreditNoteInTx(tx, context, existing[0].id);
    }

    const invoices = await tx.query<{
      id: string;
      number: string | null;
      currency: string;
      total_minor: string;
      credited_minor: string;
      tax_inclusive: boolean;
      finalized_at: string | Date | null;
    }>(
      `select id, number, currency, total_minor::text, credited_minor::text, tax_inclusive, finalized_at
         from invoices where business_id = $1 and id = $2 for update`,
      [context.businessId, input.invoiceId],
    );
    const invoice = invoices[0];
    if (!invoice) throw new NotFoundError("Invoice not found");
    if (invoice.finalized_at === null) throw new ConflictError("Only a finalized invoice can be credited");

    const voided = await tx.query<{ id: string }>(
      `select id from credit_notes where business_id = $1 and invoice_id = $2 and voids_invoice limit 1`,
      [context.businessId, input.invoiceId],
    );
    if (voided[0]) throw new ConflictError("That invoice is already voided by a credit note");

    const business = await businessSettings(tx, context.businessId);
    const issueDate = input.issueDate ?? localToday(business.timezone);
    assertDate(issueDate, "Credit note date");

    const totals = invoiceTotals(invoice.currency, input.lines, null);
    const credited = BigInt(invoice.credited_minor);
    const total = BigInt(invoice.total_minor);
    const creditable = total - credited > 0n ? total - credited : 0n;
    if (totals.totalMinor > creditable) {
      throw new ConflictError("The credit note is more than the invoice still credits");
    }

    // What is still owed right now. The rest of the credit stays on account.
    const paid = await tx.query<{ allocated: string }>(
      `select coalesce(sum(case direction when 'apply' then amount_minor else -amount_minor end), 0)::text as allocated
         from payment_allocations where business_id = $1 and invoice_id = $2`,
      [context.businessId, input.invoiceId],
    );
    const allocated = BigInt(paid[0]?.allocated ?? "0");
    const balance = total - allocated - credited > 0n ? total - allocated - credited : 0n;
    const appliedToInvoice = totals.totalMinor < balance ? totals.totalMinor : balance;
    const toCustomerCredit = totals.totalMinor - appliedToInvoice;

    const number = await nextDocumentNumber(tx, context.businessId, "credit_note", issueDate);

    const inserted = await tx.query<{ id: string }>(
      `insert into credit_notes
         (business_id, number, series, invoice_id, customer_id, issue_date, reason, subtotal_minor,
          discount_minor, net_minor, tax_minor, total_minor, currency, voids_invoice,
          applied_to_invoice_minor, to_customer_credit_minor, idempotency_key, created_by_user_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       returning id`,
      [
        context.businessId,
        number,
        "CN",
        input.invoiceId,
        null,
        issueDate,
        reason,
        totals.subtotalMinor.toString(),
        totals.discountMinor.toString(),
        totals.netMinor.toString(),
        totals.taxMinor.toString(),
        totals.totalMinor.toString(),
        invoice.currency,
        input.voidsInvoice ?? false,
        appliedToInvoice.toString(),
        toCustomerCredit.toString(),
        key,
        context.userId,
      ],
    );
    const creditNoteId = inserted[0]?.id;
    if (!creditNoteId) throw new Error("Could not create the credit note");

    const productIds = [
      ...new Set(
        input.lines
          .map((line) => line.productId)
          .filter((id): id is string => typeof id === "string" && id.length > 0),
      ),
    ];
    const productCosts = await resolveProductCosts(tx, context.businessId, productIds);
    let cogsReturnMinor = 0n;
    for (const [index, line] of totals.lines.entries()) {
      const source = input.lines[index]!;
      const productId = source.productId ?? line.productId ?? null;
      const cost = productId ? productCosts.get(productId) : undefined;
      const costKnown = cost !== undefined && cost > 0n;
      const unitCost = costKnown ? cost! : 0n;
      if (costKnown) cogsReturnMinor += lineBase(line.quantity, unitCost);
      await tx.query(
        `insert into credit_note_lines
           (business_id, credit_note_id, description, product_name, sku, quantity, unit_price_minor,
            discount_minor, net_minor, tax_rate_bp, tax_name, tax_minor, line_total_minor, position,
            product_id, cost_known, cost_minor)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
        [
          context.businessId,
          creditNoteId,
          source.description ?? line.productName,
          line.productName,
          line.sku,
          line.quantity,
          line.unitPriceMinor.toString(),
          line.discountMinor.toString(),
          line.netMinor.toString(),
          line.taxRateBp,
          line.taxName,
          line.taxMinor.toString(),
          line.totalMinor.toString(),
          index,
          productId,
          costKnown,
          unitCost.toString(),
        ],
      );
    }

    const lines: PostLine[] = [
      { accountId: business.revenueAccountId, debitMinor: totals.netMinor, creditMinor: 0n },
      { accountId: business.receivableAccountId, debitMinor: 0n, creditMinor: appliedToInvoice },
      { accountId: business.advanceAccountId, debitMinor: 0n, creditMinor: toCustomerCredit },
    ];
    if (totals.taxMinor > 0n) {
      lines.push({ accountId: business.taxAccountId, debitMinor: totals.taxMinor, creditMinor: 0n });
    }
    if (cogsReturnMinor > 0n) {
      const accounts = await cogsAccounts(tx, context.businessId);
      if (!accounts) throw new ValidationError("The cost of goods accounts are missing from the chart");
      lines.push(
        { accountId: accounts.inventoryAccountId, debitMinor: cogsReturnMinor, creditMinor: 0n },
        { accountId: accounts.cogsAccountId, debitMinor: 0n, creditMinor: cogsReturnMinor },
      );
    }

    const entry = await postEntryInTx(tx, context, {
      entryDate: issueDate,
      memo: `Credit note ${number} for invoice ${invoice.number ?? ""}`.trim(),
      lines: lines.filter((line) => line.debitMinor > 0n || line.creditMinor > 0n),
      sourceType: "credit_note",
      sourceId: creditNoteId,
      idempotencyKey: `credit_note:${creditNoteId}:post`,
    });
    await tx.query(`update credit_notes set journal_entry_id = $3 where business_id = $1 and id = $2`, [
      context.businessId,
      creditNoteId,
      entry.id,
    ]);

    if (appliedToInvoice > 0n) {
      await tx.query(
        `update invoices set credited_minor = credited_minor + $3 where business_id = $1 and id = $2`,
        [context.businessId, input.invoiceId, appliedToInvoice.toString()],
      );
    }

    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "credit_note.create",
      entity: "credit_note",
      entityId: creditNoteId,
      after: {
        number,
        invoiceId: input.invoiceId,
        totalMinor: totals.totalMinor.toString(),
        appliedToInvoiceMinor: appliedToInvoice.toString(),
        toCustomerCreditMinor: toCustomerCredit.toString(),
      },
    });

    return getCreditNoteInTx(tx, context, creditNoteId);
  });
}

export async function getCreditNoteInTx(tx: Tx, context: PermissionContext, creditNoteId: string): Promise<CreditNoteDetail> {
  const rows = await tx.query<CreditNoteRow & { invoice_number: string | null }>(
    `select c.*, i.number as invoice_number
       from credit_notes c
       join invoices i on i.business_id = c.business_id and i.id = c.invoice_id
      where c.business_id = $1 and c.id = $2`,
    [context.businessId, creditNoteId],
  );
  const note = rows[0];
  if (!note) throw new NotFoundError("Credit note not found");

  const lines = await tx.query<CreditLineRow>(
    `select description, quantity::text, unit_price_minor::text, discount_minor::text, net_minor::text,
            tax_rate_bp, tax_name, tax_minor::text, line_total_minor::text
       from credit_note_lines where business_id = $1 and credit_note_id = $2 order by position asc`,
    [context.businessId, creditNoteId],
  );

  return {
    id: note.id,
    number: note.number,
    series: note.series,
    invoiceId: note.invoice_id,
    invoiceNumber: note.invoice_number,
    issueDate: isoDate(note.issue_date),
    reason: note.reason,
    currency: note.currency,
    subtotalMinor: String(note.subtotal_minor),
    discountMinor: String(note.discount_minor),
    netMinor: String(note.net_minor),
    taxMinor: String(note.tax_minor),
    totalMinor: String(note.total_minor),
    appliedToInvoiceMinor: String(note.applied_to_invoice_minor),
    toCustomerCreditMinor: String(note.to_customer_credit_minor),
    voidsInvoice: note.voids_invoice,
    journalEntryId: note.journal_entry_id,
    lines: lines.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unitPriceMinor: String(line.unit_price_minor),
      discountMinor: String(line.discount_minor),
      netMinor: String(line.net_minor),
      taxRateBp: Number(line.tax_rate_bp),
      taxName: line.tax_name,
      taxMinor: String(line.tax_minor),
      totalMinor: String(line.line_total_minor),
    })),
  };
}

export async function getCreditNote(db: Db, context: PermissionContext, creditNoteId: string): Promise<CreditNoteDetail> {
  return withTenant(db, context, (tx) => getCreditNoteInTx(tx, context, creditNoteId));
}

export async function listCreditNotes(db: Db, context: PermissionContext, limit = 100): Promise<CreditNoteDetail[]> {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ id: string }>(
      `select id from credit_notes where business_id = $1 order by issue_date desc, created_at desc limit $2`,
      [context.businessId, Math.min(Math.max(limit, 1), 200)],
    );
    const notes: CreditNoteDetail[] = [];
    for (const row of rows) notes.push(await getCreditNoteInTx(tx, context, row.id));
    return notes;
  });
}
