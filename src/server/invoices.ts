/**
 * Invoices: drafts, finalize, numbering, public link.
 *
 * Two rules from the plan drive this file:
 *
 * 1. A draft has no number and can be edited freely. Finalizing allocates the
 *    next gapless number for the business and posts the journal entry in the
 *    SAME transaction, so a number never exists without its ledger entry.
 * 2. A finalized invoice is a tax document. The database refuses edits and
 *    deletes (0011 triggers); corrections are credit notes.
 */

import {
  balanceMinor,
  formatDocumentNumber,
  invoiceStatus,
  invoiceTotals,
  type DocumentDiscount,
  type InvoiceLineInput,
  type InvoiceStatus,
} from "@/domain/invoice";
import { formatMoney, lineBase, parseMoney } from "@/domain/money";
import { brand } from "@/lib/brand";
import { recordAudit } from "./audit";
import { outstandingMinor } from "./customer-balance";
import { enqueue } from "./email/queue";
import { invoiceEmail } from "./email/templates";
import { withTenant, type Db, type Tx } from "./db";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { nextSequence, postEntryInTx, type PostLine } from "./ledger";
import { can, type PermissionContext } from "./rbac";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function assertDate(value: string, field = "Date"): void {
  if (!DATE_PATTERN.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new ValidationError(`${field} must be a calendar date (YYYY-MM-DD)`);
  }
}

/** Today in the business's time zone, not the server's. */
export function localToday(timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date())
    .slice(0, 10);
}

export type BusinessSettings = {
  id: string;
  name: string;
  currency: string;
  country: string;
  timezone: string;
  invoiceNumberFormat: string;
  creditNoteNumberFormat: string;
  invoiceTerms: string;
  invoiceFooter: string;
  invoiceTemplate: Record<string, unknown>;
  taxNumber: string;
  address: string;
  taxInclusive: boolean;
  receivableAccountId: string;
  revenueAccountId: string;
  taxAccountId: string;
  advanceAccountId: string;
};

export async function businessSettings(tx: Tx, businessId: string): Promise<BusinessSettings> {
  const rows = await tx.query<Record<string, string | boolean | Record<string, unknown>>>(
    `select id, name, currency, country, timezone, invoice_number_format, credit_note_number_format,
            invoice_terms, invoice_footer, invoice_template, tax_number, address, tax_inclusive,
            receivable_account_id, revenue_account_id, tax_account_id, advance_account_id
       from businesses where id = $1`,
    [businessId],
  );
  const row = rows[0];
  if (!row) throw new NotFoundError("Business not found");
  return {
    id: String(row.id),
    name: String(row.name),
    currency: String(row.currency),
    country: String(row.country),
    timezone: String(row.timezone),
    invoiceNumberFormat: String(row.invoice_number_format),
    creditNoteNumberFormat: String(row.credit_note_number_format),
    invoiceTerms: String(row.invoice_terms),
    invoiceFooter: String(row.invoice_footer),
    invoiceTemplate: (row.invoice_template as Record<string, unknown>) ?? {},
    taxNumber: String(row.tax_number ?? ""),
    address: String(row.address ?? ""),
    taxInclusive: Boolean(row.tax_inclusive),
    receivableAccountId: String(row.receivable_account_id),
    revenueAccountId: String(row.revenue_account_id),
    taxAccountId: String(row.tax_account_id),
    advanceAccountId: String(row.advance_account_id),
  };
}

/** Allocate the next document number in one scope (`invoice`, `credit_note`). */
export async function nextDocumentNumber(
  tx: Tx,
  businessId: string,
  scope: "invoice" | "credit_note",
  date: string,
  cutOff?: { totalMinor: bigint; subtotalMinor: bigint; netMinor: bigint; taxMinor: bigint; discountMinor: bigint },
): Promise<string> {
  void cutOff;
  const business = await businessSettings(tx, businessId);
  const sequence = await nextSequence(tx, businessId, scope);
  const format = scope === "invoice" ? business.invoiceNumberFormat : business.creditNoteNumberFormat;
  return formatDocumentNumber(format, date, sequence, scope === "invoice" ? "INV" : "CN");
}

export type InvoiceLineInputDto = InvoiceLineInput;

export type InvoiceDraftInput = {
  customerId?: string | null;
  issueDate?: string;
  dueDate?: string | null;
  paymentTermsDays?: number;
  notes?: string;
  taxInclusive?: boolean;
  series?: string;
  discount?: DocumentDiscount;
  lines: InvoiceLineInput[];
  idempotencyKey?: string;
};

type InvoiceRow = {
  id: string;
  business_id: string;
  number: string | null;
  series: string;
  customer_id: string | null;
  customer_name: string;
  customer_tax_number: string;
  customer_address: string;
  issue_date: string | Date;
  due_date: string | Date | null;
  subtotal_minor: string;
  discount_minor: string;
  net_minor: string;
  tax_minor: string;
  total_minor: string;
  paid_minor: string;
  credited_minor: string;
  currency: string;
  notes: string;
  tax_inclusive: boolean;
  payment_terms_days: number;
  finalized_at: string | Date | null;
  finalized_by: string | null;
  idempotency_key: string | null;
  journal_entry_id: string | null;
  public_token_hash: string | null;
  public_token_created_at: string | Date | null;
  public_token_revoked_at: string | Date | null;
  public_token_expires_at: string | Date | null;
  is_sample: boolean;
  created_at: string | Date;
};

type InvoiceLineRow = {
  id: string;
  product_id: string | null;
  product_name: string;
  sku: string;
  unit: string;
  description: string;
  quantity: string;
  unit_price_minor: string;
  discount_minor: string;
  net_minor: string;
  tax_rate_bp: number;
  tax_name: string;
  tax_minor: string;
  line_total_minor: string;
  tax_inclusive: boolean;
  position: number;
};

function isoDate(value: string | Date | null): string | null {
  if (value === null) return null;
  if (typeof value === "string") return value.slice(0, 10);
  const useUtc = value.getUTCHours() === 0 && value.getUTCMinutes() === 0 && value.getUTCSeconds() === 0 && value.getUTCMilliseconds() === 0;
  const year = useUtc ? value.getUTCFullYear() : value.getFullYear();
  const month = String((useUtc ? value.getUTCMonth() : value.getMonth()) + 1).padStart(2, "0");
  const day = String(useUtc ? value.getUTCDate() : value.getDate()).padStart(2, "0");
  return `${String(year).padStart(4, "0")}-${month}-${day}`;
}

async function customerSnapshot(tx: Tx, businessId: string, customerId: string | null | undefined) {
  if (!customerId) return { customerName: "", customerTaxNumber: "", customerAddress: "" };
  const rows = await tx.query<{ name: string; tax_number: string; address: string }>(
    `select name, tax_number, address from customers where business_id = $1 and id = $2`,
    [businessId, customerId],
  );
  const row = rows[0];
  if (!row) throw new ValidationError("That customer does not exist in this business");
  return {
    customerName: row.name,
    customerTaxNumber: row.tax_number ?? "",
    customerAddress: row.address ?? "",
  };
}

/**
 * Freeze what the product said when the line was added. A later rename or
 * price change must not rewrite a document the customer already holds.
 */
async function resolveLineSnapshots(tx: Tx, businessId: string, lines: InvoiceLineInput[]): Promise<InvoiceLineInput[]> {
  const resolved: InvoiceLineInput[] = [];
  for (const line of lines) {
    if (!line.productId) {
      resolved.push(line);
      continue;
    }
    const rows = await tx.query<{ name: string; sku: string; unit: string }>(
      `select name, sku, unit from products where business_id = $1 and id = $2`,
      [businessId, line.productId],
    );
    const product = rows[0];
    if (!product) throw new ValidationError("A product on this document does not exist in this business");
    resolved.push({
      ...line,
      productName: line.productName ?? product.name,
      sku: line.sku ?? product.sku,
      unit: line.unit ?? product.unit,
    });
  }
  return resolved;
}

async function writeLines(tx: Tx, businessId: string, invoiceId: string, totals: ReturnType<typeof invoiceTotals>, lines: InvoiceLineInput[]) {
  for (const [index, line] of totals.lines.entries()) {
    const input = lines[index]!;
    await tx.query(
      `insert into invoice_lines
         (business_id, invoice_id, product_id, product_name, sku, unit, description, quantity,
          unit_price_minor, discount_minor, net_minor, tax_rate_bp, tax_name, tax_minor,
          line_total_minor, tax_inclusive, position)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [
        businessId,
        invoiceId,
        line.productId,
        line.productName,
        line.sku,
        line.unit,
        input.description ?? line.productName,
        line.quantity,
        line.unitPriceMinor.toString(),
        line.discountMinor.toString(),
        line.netMinor.toString(),
        line.taxRateBp,
        line.taxName,
        line.taxMinor.toString(),
        line.totalMinor.toString(),
        line.taxInclusive,
        index,
      ],
    );
  }
}

async function insertInvoice(
  tx: Tx,
  context: PermissionContext,
  business: BusinessSettings,
  input: InvoiceDraftInput,
): Promise<string> {
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new ValidationError("An invoice needs at least one line");
  }
  const issueDate = input.issueDate ?? localToday(business.timezone);
  assertDate(issueDate, "Invoice date");
  const dueDate = input.dueDate ?? null;
  if (dueDate !== null) assertDate(dueDate, "Due date");
  const taxInclusive = input.taxInclusive ?? business.taxInclusive;

  const lines = await resolveLineSnapshots(tx, context.businessId, input.lines);
  const totals = invoiceTotals(business.currency, lines, input.discount ?? null);
  const snapshot = await customerSnapshot(tx, context.businessId, input.customerId);

  const rows = await tx.query<{ id: string }>(
    `insert into invoices
       (business_id, number, series, customer_id, customer_name, customer_tax_number, customer_address,
        issue_date, due_date, subtotal_minor, discount_minor, net_minor, tax_minor, total_minor,
        currency, notes, tax_inclusive, payment_terms_days, idempotency_key)
     values ($1, null, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
     returning id`,
    [
      context.businessId,
      input.series ?? "INV",
      input.customerId ?? null,
      snapshot.customerName,
      snapshot.customerTaxNumber,
      snapshot.customerAddress,
      issueDate,
      dueDate,
      totals.subtotalMinor.toString(),
      totals.discountMinor.toString(),
      totals.netMinor.toString(),
      totals.taxMinor.toString(),
      totals.totalMinor.toString(),
      business.currency,
      input.notes ?? "",
      taxInclusive,
      Math.min(Math.max(input.paymentTermsDays ?? 0, 0), 365),
      input.idempotencyKey?.trim() || null,
    ],
  );
  const invoiceId = rows[0]?.id;
  if (!invoiceId) throw new Error("Could not create the invoice");

  await writeLines(tx, context.businessId, invoiceId, totals, lines);

  await recordAudit(tx, {
    businessId: context.businessId,
    actorUserId: context.userId,
    action: "invoice.create",
    entity: "invoice",
    entityId: invoiceId,
    after: { totalMinor: totals.totalMinor.toString(), lines: totals.lines.length, customerId: input.customerId ?? null },
  });

  return invoiceId;
}

export async function createDraft(db: Db, context: PermissionContext, input: InvoiceDraftInput): Promise<InvoiceDetail> {
  const key = input.idempotencyKey?.trim() || null;
  try {
    return await withTenant(db, context, async (tx) => {
      if (key) {
        const existing = await tx.query<{ id: string }>(
          `select id from invoices where business_id = $1 and idempotency_key = $2`,
          [context.businessId, key],
        );
        if (existing[0]) return getInvoiceInTx(tx, context, existing[0].id);
      }
      const business = await businessSettings(tx, context.businessId);
      const id = await insertInvoice(tx, context, business, input);
      return getInvoiceInTx(tx, context, id);
    });
  } catch (error) {
    if (key && isUniqueViolation(error)) {
      return withTenant(db, context, async (tx) => {
        const rows = await tx.query<{ id: string }>(
          `select id from invoices where business_id = $1 and idempotency_key = $2`,
          [context.businessId, key],
        );
        if (!rows[0]) throw new ConflictError("Could not resolve the duplicate invoice");
        return getInvoiceInTx(tx, context, rows[0].id);
      });
    }
    throw error;
  }
}

export async function updateDraft(
  db: Db,
  context: PermissionContext,
  invoiceId: string,
  input: InvoiceDraftInput,
): Promise<InvoiceDetail> {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ finalized_at: string | Date | null }>(
      `select finalized_at from invoices where business_id = $1 and id = $2 for update`,
      [context.businessId, invoiceId],
    );
    const row = rows[0];
    if (!row) throw new NotFoundError("Invoice not found");
    if (row.finalized_at !== null) throw new ConflictError("A finalized invoice cannot be edited; use a credit note");

    const business = await businessSettings(tx, context.businessId);
    if (!Array.isArray(input.lines) || input.lines.length === 0) {
      throw new ValidationError("An invoice needs at least one line");
    }
    const issueDate = input.issueDate ?? localToday(business.timezone);
    assertDate(issueDate, "Invoice date");
    if (input.dueDate) assertDate(input.dueDate, "Due date");

    const lines = await resolveLineSnapshots(tx, context.businessId, input.lines);
    const totals = invoiceTotals(business.currency, lines, input.discount ?? null);
    const snapshot = await customerSnapshot(tx, context.businessId, input.customerId);

    await tx.query(
      `update invoices set
         customer_id = $3, customer_name = $4, customer_tax_number = $5, customer_address = $6,
         issue_date = $7, due_date = $8, subtotal_minor = $9, discount_minor = $10, net_minor = $11,
         tax_minor = $12, total_minor = $13, notes = $14, tax_inclusive = $15, payment_terms_days = $16
       where business_id = $1 and id = $2`,
      [
        context.businessId,
        invoiceId,
        input.customerId ?? null,
        snapshot.customerName,
        snapshot.customerTaxNumber,
        snapshot.customerAddress,
        issueDate,
        input.dueDate ?? null,
        totals.subtotalMinor.toString(),
        totals.discountMinor.toString(),
        totals.netMinor.toString(),
        totals.taxMinor.toString(),
        totals.totalMinor.toString(),
        input.notes ?? "",
        input.taxInclusive ?? business.taxInclusive,
        Math.min(Math.max(input.paymentTermsDays ?? 0, 0), 365),
      ],
    );

    await tx.query(`delete from invoice_lines where business_id = $1 and invoice_id = $2`, [context.businessId, invoiceId]);
    await writeLines(tx, context.businessId, invoiceId, totals, lines);

    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "invoice.update",
      entity: "invoice",
      entityId: invoiceId,
      after: { totalMinor: totals.totalMinor.toString() },
    });

    return getInvoiceInTx(tx, context, invoiceId);
  });
}

/** Product costs for the given product ids. Missing ids are simply absent. */
export async function resolveProductCosts(
  tx: Tx,
  businessId: string,
  productIds: string[],
): Promise<Map<string, bigint>> {
  if (productIds.length === 0) return new Map();
  const rows = await tx.query<{ id: string; cost_minor: string }>(
    `select id, cost_minor::text as cost_minor from products
      where business_id = $1 and id = any($2::uuid[])`,
    [businessId, productIds],
  );
  return new Map(rows.map((row) => [row.id, BigInt(row.cost_minor)]));
}

/** The two accounts a cost-of-goods posting moves between. */
export async function cogsAccounts(
  tx: Tx,
  businessId: string,
): Promise<{ cogsAccountId: string; inventoryAccountId: string } | null> {
  const rows = await tx.query<{ id: string; code: string }>(
    `select id, code from accounts where business_id = $1 and code in ('5000', '1200')`,
    [businessId],
  );
  const cogs = rows.find((row) => row.code === "5000");
  const inventory = rows.find((row) => row.code === "1200");
  if (!cogs || !inventory) return null;
  return { cogsAccountId: cogs.id, inventoryAccountId: inventory.id };
}

/** Post the sale: debit receivable, credit revenue and tax. */
export async function salePostLines(tx: Tx, business: BusinessSettings, totals: { totalMinor: bigint; netMinor: bigint; taxMinor: bigint }): Promise<PostLine[]> {
  const lines: PostLine[] = [
    { accountId: business.receivableAccountId, debitMinor: totals.totalMinor, creditMinor: 0n },
    { accountId: business.revenueAccountId, debitMinor: 0n, creditMinor: totals.netMinor },
  ];
  if (totals.taxMinor > 0n) {
    lines.push({ accountId: business.taxAccountId, debitMinor: 0n, creditMinor: totals.taxMinor });
  }
  return lines;
}

export async function finalizeInvoice(
  db: Db,
  context: PermissionContext,
  invoiceId: string,
  idempotencyKey?: string,
  options: { overrideCreditLimit?: boolean } = {},
): Promise<InvoiceDetail> {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<InvoiceRow>(
      `select * from invoices where business_id = $1 and id = $2 for update`,
      [context.businessId, invoiceId],
    );
    const invoice = rows[0];
    if (!invoice) throw new NotFoundError("Invoice not found");
    if (invoice.finalized_at !== null) return getInvoiceInTx(tx, context, invoiceId);

    const lines = await tx.query<InvoiceLineRow>(
      `select * from invoice_lines where business_id = $1 and invoice_id = $2 order by position asc`,
      [context.businessId, invoiceId],
    );
    if (lines.length === 0) throw new ValidationError("An invoice needs at least one line before you finalize it");

    // The stored totals are the sum of the stored lines. Refuse to finalize a
    // document whose numbers drifted: a tax invoice must not be a lie.
    const net = lines.reduce((sum, line) => sum + BigInt(line.net_minor), 0n);
    const tax = lines.reduce((sum, line) => sum + BigInt(line.tax_minor), 0n);
    const total = lines.reduce((sum, line) => sum + BigInt(line.line_total_minor), 0n);
    if (net !== BigInt(invoice.net_minor) || tax !== BigInt(invoice.tax_minor) || total !== BigInt(invoice.total_minor) || net + tax !== total) {
      throw new ConflictError("The invoice totals no longer match its lines; edit the draft and try again");
    }

    const business = await businessSettings(tx, context.businessId);
    const issueDate = isoDate(invoice.issue_date)!;

    // The credit limit is a business setting, and this is the moment it binds.
    // `warn` still finalizes (the audit row records it); `block` refuses unless
    // the caller holds the override permission and asked for it explicitly.
    if (invoice.customer_id) {
      const limits = await tx.query<{ credit_limit_minor: string; credit_limit_mode: string }>(
        `select c.credit_limit_minor::text, b.credit_limit_mode
           from customers c join businesses b on b.id = c.business_id
          where c.business_id = $1 and c.id = $2`,
        [context.businessId, invoice.customer_id],
      );
      const limit = BigInt(limits[0]?.credit_limit_minor ?? "0");
      const mode = limits[0]?.credit_limit_mode ?? "warn";
      if (mode !== "off" && limit > 0n) {
        const outstanding = await outstandingMinor(tx, context.businessId, invoice.customer_id);
        const after = outstanding + total;
        if (after > limit) {
          const canOverride = can(context.role, "credit_limits.override");
          const override = options.overrideCreditLimit === true && canOverride;
          if (mode === "block" && !override) {
            throw new ConflictError(
              `This invoice would put the customer ${business.currency} ${formatMoney(after - limit, business.currency)} over their credit limit`,
            );
          }
          await recordAudit(tx, {
            businessId: context.businessId,
            actorUserId: context.userId,
            action: override ? "invoice.credit_limit.override" : "invoice.credit_limit.warning",
            entity: "invoice",
            entityId: invoiceId,
            before: { outstandingMinor: outstanding.toString(), creditLimitMinor: limit.toString() },
            after: { invoiceTotalMinor: total.toString(), afterMinor: after.toString() },
          });
        }
      }
    }

    // Snapshot each product line's cost while the invoice is still a draft, and
    // compute the cost of goods for the lines whose product has a cost.
    const productIds = [...new Set(lines.map((line) => line.product_id).filter((id): id is string => Boolean(id)))];
    const productCosts = await resolveProductCosts(tx, context.businessId, productIds);
    let cogsMinor = 0n;
    for (const line of lines) {
      if (!line.product_id) continue;
      const cost = productCosts.get(line.product_id);
      const known = cost !== undefined && cost > 0n;
      const unitCost = known ? cost! : 0n;
      await tx.query(
        `update invoice_lines set cost_known = $3, cost_minor = $4 where business_id = $1 and id = $2`,
        [context.businessId, line.id, known, unitCost.toString()],
      );
      if (known) cogsMinor += lineBase(line.quantity, unitCost);
    }

    const number = await nextDocumentNumber(tx, context.businessId, "invoice", issueDate);
    const postLines = await salePostLines(tx, business, {
      totalMinor: total,
      netMinor: net,
      taxMinor: tax,
    });
    if (cogsMinor > 0n) {
      const accounts = await cogsAccounts(tx, context.businessId);
      if (!accounts) throw new ValidationError("The cost of goods accounts are missing from the chart");
      postLines.push(
        { accountId: accounts.cogsAccountId, debitMinor: cogsMinor, creditMinor: 0n },
        { accountId: accounts.inventoryAccountId, debitMinor: 0n, creditMinor: cogsMinor },
      );
    }

    const entry = await postEntryInTx(tx, context, {
      entryDate: issueDate,
      memo: `Invoice ${number}`,
      lines: postLines,
      sourceType: "invoice",
      sourceId: invoiceId,
      idempotencyKey: `invoice:${invoiceId}:finalize`,
    });

    await tx.query(
      `update invoices set number = $3, finalized_at = now(), finalized_by = $4,
              journal_entry_id = $5, idempotency_key = coalesce(idempotency_key, $6)
       where business_id = $1 and id = $2`,
      [context.businessId, invoiceId, number, context.userId, entry.id, idempotencyKey?.trim() || null],
    );

    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "invoice.finalize",
      entity: "invoice",
      entityId: invoiceId,
      before: { number: null },
      after: { number, totalMinor: total.toString(), journalEntryId: entry.id },
    });

    return getInvoiceInTx(tx, context, invoiceId);
  });
}

export type InvoiceDetail = {
  id: string;
  number: string | null;
  series: string;
  status: InvoiceStatus;
  customerId: string | null;
  customerName: string;
  customerTaxNumber: string;
  customerAddress: string;
  issueDate: string;
  dueDate: string | null;
  currency: string;
  notes: string;
  taxInclusive: boolean;
  paymentTermsDays: number;
  subtotalMinor: string;
  discountMinor: string;
  netMinor: string;
  taxMinor: string;
  totalMinor: string;
  paidMinor: string;
  creditedMinor: string;
  balanceMinor: string;
  creditableMinor: string;
  finalizedAt: string | null;
  voided: boolean;
  journalEntryId: string | null;
  publicLink: { active: boolean; createdAt: string | null; expiresAt: string | null } | null;
  totalsLabel: { total: string; balance: string; net: string; tax: string };
  taxes: { rateBp: number; name: string; netMinor: string; taxMinor: string }[];
  lines: {
    id: string;
    productId: string | null;
    productName: string;
    sku: string;
    unit: string;
    description: string;
    quantity: string;
    unitPriceMinor: string;
    discountMinor: string;
    netMinor: string;
    taxRateBp: number;
    taxName: string;
    taxMinor: string;
    totalMinor: string;
    taxInclusive: boolean;
  }[];
  payments: { id: string; paidOn: string; amountMinor: string; methodName: string; reference: string; reversed: boolean }[];
  creditNotes: { id: string; number: string; issueDate: string; totalMinor: string; reason: string }[];
};

export async function getInvoiceInTx(tx: Tx, context: PermissionContext, invoiceId: string): Promise<InvoiceDetail> {
  const rows = await tx.query<InvoiceRow>(
    `select * from invoices where business_id = $1 and id = $2`,
    [context.businessId, invoiceId],
  );
  const invoice = rows[0];
  if (!invoice) throw new NotFoundError("Invoice not found");

  const lines = await tx.query<InvoiceLineRow>(
    `select * from invoice_lines where business_id = $1 and invoice_id = $2 order by position asc`,
    [context.businessId, invoiceId],
  );

  const voidedRows = await tx.query<{ id: string }>(
    `select id from credit_notes where business_id = $1 and invoice_id = $2 and voids_invoice limit 1`,
    [context.businessId, invoiceId],
  );

  const credits = await tx.query<{ id: string; number: string; issue_date: string | Date; total_minor: string; reason: string }>(
    `select id, number, issue_date, total_minor::text, reason from credit_notes
      where business_id = $1 and invoice_id = $2 order by created_at asc`,
    [context.businessId, invoiceId],
  );

  const paid = await tx.query<{ id: string; paid_on: string | Date; amount_minor: string; reference: string; name: string; reverses_payment_id: string | null; direction: string }>(
    `select p.id, p.paid_on, a.amount_minor::text, p.reference, m.name, p.reverses_payment_id, a.direction
       from payment_allocations a
       join payments p on p.business_id = a.business_id and p.id = a.payment_id
       join payment_methods m on m.business_id = p.business_id and m.id = p.method_id
      where a.business_id = $1 and a.invoice_id = $2
      order by p.paid_on asc, p.created_at asc`,
    [context.businessId, invoiceId],
  );

  const paidMinor = BigInt(invoice.paid_minor);
  const creditedMinor = BigInt(invoice.credited_minor);
  const totalMinor = BigInt(invoice.total_minor);
  const currency = invoice.currency;
  const business = await businessSettings(tx, context.businessId);

  const status = invoiceStatus(
    {
      finalizedAt: isoDate(invoice.finalized_at),
      issueDate: isoDate(invoice.issue_date)!,
      dueDate: isoDate(invoice.due_date),
      totalMinor,
      paidMinor,
      creditedMinor,
      voided: voidedRows.length > 0,
    },
    localToday(business.timezone),
  );

  const taxes = new Map<string, { rateBp: number; name: string; netMinor: bigint; taxMinor: bigint }>();
  for (const line of lines) {
    const key = `${line.tax_rate_bp}:${line.tax_name}`;
    const bucket = taxes.get(key) ?? { rateBp: Number(line.tax_rate_bp), name: line.tax_name, netMinor: 0n, taxMinor: 0n };
    bucket.netMinor += BigInt(line.net_minor);
    bucket.taxMinor += BigInt(line.tax_minor);
    taxes.set(key, bucket);
  }

  const balance = balanceMinor({ totalMinor, paidMinor, creditedMinor });

  return {
    id: invoice.id,
    number: invoice.number,
    series: invoice.series,
    status,
    customerId: invoice.customer_id,
    customerName: invoice.customer_name,
    customerTaxNumber: invoice.customer_tax_number,
    customerAddress: invoice.customer_address,
    issueDate: isoDate(invoice.issue_date)!,
    dueDate: isoDate(invoice.due_date),
    currency,
    notes: invoice.notes,
    taxInclusive: invoice.tax_inclusive,
    paymentTermsDays: Number(invoice.payment_terms_days),
    subtotalMinor: String(invoice.subtotal_minor),
    discountMinor: String(invoice.discount_minor),
    netMinor: String(invoice.net_minor),
    taxMinor: String(invoice.tax_minor),
    totalMinor: String(invoice.total_minor),
    paidMinor: paidMinor.toString(),
    creditedMinor: creditedMinor.toString(),
    balanceMinor: balance.toString(),
    creditableMinor: (totalMinor - creditedMinor > 0n ? totalMinor - creditedMinor : 0n).toString(),
    finalizedAt: isoDate(invoice.finalized_at),
    voided: voidedRows.length > 0,
    journalEntryId: invoice.journal_entry_id,
    publicLink:
      invoice.public_token_hash === null
        ? null
        : {
            active: publicLinkActive({
              revokedAt: invoice.public_token_revoked_at,
              expiresAt: invoice.public_token_expires_at,
            }),
            createdAt: isoDate(invoice.public_token_created_at),
            expiresAt: isoDate(invoice.public_token_expires_at),
          },
    totalsLabel: {
      total: formatMoney(totalMinor, currency),
      balance: formatMoney(balance, currency),
      net: formatMoney(BigInt(invoice.net_minor), currency),
      tax: formatMoney(BigInt(invoice.tax_minor), currency),
    },
    taxes: [...taxes.values()].map((bucket) => ({
      rateBp: bucket.rateBp,
      name: bucket.name,
      netMinor: bucket.netMinor.toString(),
      taxMinor: bucket.taxMinor.toString(),
    })),
    lines: lines.map((line) => ({
      id: line.id,
      productId: line.product_id,
      productName: line.product_name,
      sku: line.sku,
      unit: line.unit,
      description: line.description,
      quantity: line.quantity,
      unitPriceMinor: String(line.unit_price_minor),
      discountMinor: String(line.discount_minor),
      netMinor: String(line.net_minor),
      taxRateBp: Number(line.tax_rate_bp),
      taxName: line.tax_name,
      taxMinor: String(line.tax_minor),
      totalMinor: String(line.line_total_minor),
      taxInclusive: line.tax_inclusive,
    })),
    payments: paid.map((row) => ({
      id: row.id,
      paidOn: isoDate(row.paid_on)!,
      amountMinor: row.direction === "reverse" ? `-${row.amount_minor}` : row.amount_minor,
      methodName: row.name,
      reference: row.reference,
      reversed: row.reverses_payment_id !== null,
    })),
    creditNotes: credits.map((row) => ({
      id: row.id,
      number: row.number,
      issueDate: isoDate(row.issue_date)!,
      totalMinor: String(row.total_minor),
      reason: row.reason,
    })),
  };
}

export async function getInvoice(db: Db, context: PermissionContext, invoiceId: string): Promise<InvoiceDetail> {
  return withTenant(db, context, (tx) => getInvoiceInTx(tx, context, invoiceId));
}

export async function listInvoices(
  db: Db,
  context: PermissionContext,
  options: { status?: string; query?: string; limit?: number } = {},
): Promise<InvoiceDetail[]> {
  return withTenant(db, context, async (tx) => {
    const business = await businessSettings(tx, context.businessId);
    const today = localToday(business.timezone);
    const rows = await tx.query<InvoiceRow>(
      `select * from invoices
        where business_id = $1
          and ($2::text = '' or customer_name ilike '%' || $2 || '%' or coalesce(number, '') ilike '%' || $2 || '%')
        order by issue_date desc, created_at desc
        limit $3`,
      [context.businessId, options.query?.trim() ?? "", Math.min(Math.max(options.limit ?? 100, 1), 200)],
    );

    const details: InvoiceDetail[] = [];
    for (const row of rows) {
      const detail = await getInvoiceInTx(tx, context, row.id);
      if (!options.status || options.status === "all" || detail.status === options.status) details.push(detail);
    }
    void today;
    return details;
  });
}

/* ------------------------------------------------------------ public link */

/**
 * Whether a public link still opens. Revocation is permanent; expiry is optional.
 * Pure so the rule can be tested without writing to a finalized invoice (the
 * database refuses edits to it, by design).
 */
export function publicLinkActive(
  link: { revokedAt: string | Date | null; expiresAt: string | Date | null },
  now = Date.now(),
): boolean {
  if (link.revokedAt !== null) return false;
  if (link.expiresAt === null) return true;
  return new Date(link.expiresAt).getTime() > now;
}

/** Days a new public link stays valid. NULL means it lives until revoked. */
function expiryFrom(expiresInDays: number | null | undefined): string | null {
  if (expiresInDays === null || expiresInDays === undefined) return null;
  if (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 365) {
    throw new ValidationError("The link can expire in 1 to 365 days");
  }
  return new Date(Date.now() + expiresInDays * 86_400_000).toISOString();
}

export async function createPublicLink(
  db: Db,
  context: PermissionContext,
  invoiceId: string,
  expiresInDays?: number | null,
): Promise<{ token: string; path: string; expiresAt: string | null }> {
  const token = randomToken();
  const hash = tokenHash(token);
  const expiresAt = expiryFrom(expiresInDays);
  await withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ finalized_at: string | Date | null }>(
      `select finalized_at from invoices where business_id = $1 and id = $2 for update`,
      [context.businessId, invoiceId],
    );
    if (!rows[0]) throw new NotFoundError("Invoice not found");
    if (rows[0].finalized_at === null) throw new ConflictError("Finalize the invoice before you share it");
    await tx.query(
      `update invoices set public_token_hash = $3, public_token_created_at = now(),
              public_token_revoked_at = null, public_token_expires_at = $4
        where business_id = $1 and id = $2`,
      [context.businessId, invoiceId, hash, expiresAt],
    );
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "invoice.share",
      entity: "invoice",
      entityId: invoiceId,
      after: { publicLink: "created", expiresAt },
    });
  });
  return { token, path: `/i/${token}`, expiresAt };
}

export async function revokePublicLink(db: Db, context: PermissionContext, invoiceId: string): Promise<void> {
  await withTenant(db, context, async (tx) => {
    const updated = await tx.query<{ id: string }>(
      `update invoices set public_token_revoked_at = now()
        where business_id = $1 and id = $2
          and public_token_hash is not null and public_token_revoked_at is null
        returning id`,
      [context.businessId, invoiceId],
    );
    if (!updated[0]) throw new NotFoundError("This invoice has no active link");
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "invoice.share",
      entity: "invoice",
      entityId: invoiceId,
      after: { publicLink: "revoked" },
    });
  });
}

export type PublicInvoice = {
  number: string | null;
  issueDate: string;
  dueDate: string | null;
  status: InvoiceStatus;
  currency: string;
  business: {
    name: string;
    taxNumber: string;
    address: string;
    country: string;
    terms: string;
    footer: string;
    template: Record<string, unknown>;
  };
  customerName: string;
  customerTaxNumber: string;
  customerAddress: string;
  totalsLabel: { subtotal: string; discount: string; net: string; tax: string; total: string; paid: string; balance: string };
  subtotalMinor: string;
  discountMinor: string;
  netMinor: string;
  taxMinor: string;
  totalMinor: string;
  paidMinor: string;
  balanceMinor: string;
  notes: string;
  taxes: { rateBp: number; name: string; netMinor: string; taxMinor: string }[];
  lines: InvoiceDetail["lines"];
};

/** Read one invoice by its unguessable token: no session, no tenant context. */
export async function publicInvoice(db: Db, token: string): Promise<PublicInvoice> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw new NotFoundError("This link is not valid");
  const hash = tokenHash(token);

  return db.transaction(async (tx) => {
    await tx.query("select set_config('app.public_token_hash', $1, true)", [hash]);
    const rows = await tx.query<InvoiceRow>(
      `select * from invoices where public_token_hash = $1 and public_token_revoked_at is null`,
      [hash],
    );
    const invoice = rows[0];
    if (!invoice) throw new NotFoundError("This link is not valid");
    if (
      !publicLinkActive({ revokedAt: invoice.public_token_revoked_at, expiresAt: invoice.public_token_expires_at })
    ) {
      throw new NotFoundError("This link is not valid");
    }

    const businesses = await tx.query<Record<string, string | Record<string, unknown>>>(
      `select name, tax_number, address, country, invoice_terms, invoice_footer, invoice_template, timezone
         from businesses where id = $1`,
      [invoice.business_id],
    );
    const business = businesses[0];
    if (!business) throw new NotFoundError("This link is not valid");

    const lines = await tx.query<InvoiceLineRow>(
      `select * from invoice_lines where business_id = $1 and invoice_id = $2 order by position asc`,
      [invoice.business_id, invoice.id],
    );
    const voided = await tx.query<{ id: string }>(
      `select id from credit_notes where business_id = $1 and invoice_id = $2 and voids_invoice limit 1`,
      [invoice.business_id, invoice.id],
    );

    const totalMinor = BigInt(invoice.total_minor);
    const paidMinor = BigInt(invoice.paid_minor);
    const creditedMinor = BigInt(invoice.credited_minor);
    const currency = invoice.currency;
    const balance = balanceMinor({ totalMinor, paidMinor, creditedMinor });

    const taxes = new Map<string, { rateBp: number; name: string; netMinor: bigint; taxMinor: bigint }>();
    for (const line of lines) {
      const key = `${line.tax_rate_bp}:${line.tax_name}`;
      const bucket = taxes.get(key) ?? { rateBp: Number(line.tax_rate_bp), name: line.tax_name, netMinor: 0n, taxMinor: 0n };
      bucket.netMinor += BigInt(line.net_minor);
      bucket.taxMinor += BigInt(line.tax_minor);
      taxes.set(key, bucket);
    }

    return {
      number: invoice.number,
      issueDate: isoDate(invoice.issue_date)!,
      dueDate: isoDate(invoice.due_date),
      status: invoiceStatus(
        {
          finalizedAt: isoDate(invoice.finalized_at),
          issueDate: isoDate(invoice.issue_date)!,
          dueDate: isoDate(invoice.due_date),
          totalMinor,
          paidMinor,
          creditedMinor,
          voided: voided.length > 0,
        },
        localToday(String(business.timezone ?? "UTC")),
      ),
      currency,
      business: {
        name: String(business.name),
        taxNumber: String(business.tax_number ?? ""),
        address: String(business.address ?? ""),
        country: String(business.country ?? ""),
        terms: String(business.invoice_terms ?? ""),
        footer: String(business.invoice_footer ?? ""),
        template: (business.invoice_template as Record<string, unknown>) ?? {},
      },
      customerName: invoice.customer_name,
      customerTaxNumber: invoice.customer_tax_number,
      customerAddress: invoice.customer_address,
      totalsLabel: {
        subtotal: formatMoney(BigInt(invoice.subtotal_minor), currency),
        discount: formatMoney(BigInt(invoice.discount_minor), currency),
        net: formatMoney(BigInt(invoice.net_minor), currency),
        tax: formatMoney(BigInt(invoice.tax_minor), currency),
        total: formatMoney(totalMinor, currency),
        paid: formatMoney(paidMinor, currency),
        balance: formatMoney(balance, currency),
      },
      subtotalMinor: String(invoice.subtotal_minor),
      discountMinor: String(invoice.discount_minor),
      netMinor: String(invoice.net_minor),
      taxMinor: String(invoice.tax_minor),
      totalMinor: String(invoice.total_minor),
      paidMinor: paidMinor.toString(),
      balanceMinor: balance.toString(),
      notes: invoice.notes,
      taxes: [...taxes.values()].map((bucket) => ({
        rateBp: bucket.rateBp,
        name: bucket.name,
        netMinor: bucket.netMinor.toString(),
        taxMinor: bucket.taxMinor.toString(),
      })),
      lines: lines.map((line) => ({
        id: line.id,
        productId: line.product_id,
        productName: line.product_name,
        sku: line.sku,
        unit: line.unit,
        description: line.description,
        quantity: line.quantity,
        unitPriceMinor: String(line.unit_price_minor),
        discountMinor: String(line.discount_minor),
        netMinor: String(line.net_minor),
        taxRateBp: Number(line.tax_rate_bp),
        taxName: line.tax_name,
        taxMinor: String(line.tax_minor),
        totalMinor: String(line.line_total_minor),
        taxInclusive: line.tax_inclusive,
      })),
    };
  });
}

/**
 * Email the customer a revocable link. The message is queued in the same
 * transaction as the new token, so a failed send leaves no unusable link.
 */
export async function emailInvoice(
  db: Db,
  context: PermissionContext,
  invoiceId: string,
  to?: string,
  expiresInDays?: number | null,
): Promise<{ to: string; path: string; expiresAt: string | null }> {
  const token = randomToken();
  const hash = tokenHash(token);
  const path = `/i/${token}`;
  const expiresAt = expiryFrom(expiresInDays);

  await withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ finalized_at: string | Date | null; number: string | null; customer_id: string | null; total_minor: string; currency: string }>(
      `select finalized_at, number, customer_id, total_minor::text, currency from invoices
        where business_id = $1 and id = $2 for update`,
      [context.businessId, invoiceId],
    );
    const invoice = rows[0];
    if (!invoice) throw new NotFoundError("Invoice not found");
    if (invoice.finalized_at === null) throw new ConflictError("Finalize the invoice before you send it");

    const business = await businessSettings(tx, context.businessId);
    const recipients = await tx.query<{ email: string }>(
      `select email from customers where business_id = $1 and id = $2`,
      [context.businessId, invoice.customer_id],
    );
    const recipient = to?.trim() || recipients[0]?.email?.trim() || "";
    if (!recipient) throw new ValidationError("The customer has no email address; add one or send the link yourself");

    await tx.query(
      `update invoices set public_token_hash = $3, public_token_created_at = now(),
              public_token_revoked_at = null, public_token_expires_at = $4
        where business_id = $1 and id = $2`,
      [context.businessId, invoiceId, hash, expiresAt],
    );

    await enqueue(tx, {
      ...invoiceEmail(
        {
          to: recipient,
          businessName: business.name,
          number: invoice.number ?? "",
          total: formatMoney(BigInt(invoice.total_minor), invoice.currency),
          link: `${brand.urls.app}${path}`,
        },
      ),
      to: recipient,
    });

    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "invoice.email",
      entity: "invoice",
      entityId: invoiceId,
      after: { to: recipient, publicLink: "created", expiresAt },
    });
  });

  return { to: to?.trim() ?? "", path, expiresAt };
}

/* ------------------------------------------------------------- utilities */

import { createHash, randomBytes } from "node:crypto";

export function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

export function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505";
}

/** Parse a minor-unit amount sent by a client. */
export function minorFrom(value: unknown, field: string): bigint {
  if (typeof value === "string" && /^\d{1,15}$/.test(value)) return BigInt(value);
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  throw new ValidationError(`${field} must be a whole number of minor units`);
}

export function amountFromInput(value: unknown, currency: string, field: string): bigint {
  if (typeof value === "string" && value.trim() !== "") {
    try {
      return parseMoney(value, currency);
    } catch {
      throw new ValidationError(`${field} is not a valid amount`);
    }
  }
  return minorFrom(value, field);
}
