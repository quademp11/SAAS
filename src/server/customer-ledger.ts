/**
 * One customer's statement, read from the documents rather than a stored balance.
 *
 * The balance is never a column: it is invoices and opening balances charged
 * (debit) minus payments received, credit notes and bad-debt write-offs
 * (credit). An unallocated payment or a credit note above what the customer
 * owed therefore shows as an account in credit, and the figure here matches the
 * sum still open on the invoice list minus what was written off.
 *
 * Relation to the accounts, for the reconciliation:
 *
 *   customer net balance = receivable (1100) − customer credits (2200)
 *
 * `customerCreditMinor` is the negative balance of this one customer. It stays
 * zero while the advance is smaller than the debt, because the statement nets
 * the advance into the positive balance. The business-wide credit account is
 * the amount to subtract; the test asserts this formula, not a remembered
 * figure.
 */

import { formatMoney } from "@/domain/money";
import { localDateIn } from "@/domain/report-period";
import { getCustomer, type Customer } from "./customers";
import { withTenant, type Db, type Tx } from "./db";
import type { PermissionContext } from "./rbac";

export type LedgerEntryKind = "invoice" | "payment" | "credit_note" | "opening_balance" | "write_off" | "write_off_reversal";

export type LedgerEntry = {
  id: string;
  date: string;
  kind: LedgerEntryKind;
  description: string;
  reference: string;
  invoiceId: string | null;
  writeOffId: string | null;
  debitMinor: string;
  creditMinor: string;
  balanceMinor: string;
};

export type OpenInvoice = {
  id: string;
  number: string | null;
  issueDate: string;
  dueDate: string | null;
  totalMinor: string;
  balanceMinor: string;
};

export type CustomerLedger = {
  customer: Customer;
  currency: string;
  /** Positive: the customer owes this. Negative: the business holds a credit. */
  balanceMinor: string;
  balanceLabel: string;
  customerCreditMinor: string;
  creditLimitMinor: number;
  creditLimitMode: "off" | "warn" | "block";
  lastPaymentDate: string | null;
  totalDebitMinor: string;
  totalCreditMinor: string;
  openInvoices: OpenInvoice[];
  ageing: { label: string; minor: string }[];
  /** Sum of the ageing buckets; equals the receivable (1100) part of the balance. */
  ageingTotalMinor: string;
  entries: LedgerEntry[];
  generatedAt: string;
};

type RawLine = {
  id: string;
  date: string;
  kind: LedgerEntryKind;
  description: string;
  reference: string;
  invoiceId: string | null;
  writeOffId: string | null;
  debitMinor: bigint;
  creditMinor: bigint;
  sortKey: string | Date;
};

function isoDate(value: Date | string | null): string {
  if (!value) return "";
  if (value instanceof Date) {
    const useUtc = value.getUTCHours() === 0 && value.getUTCMinutes() === 0 && value.getUTCSeconds() === 0 && value.getUTCMilliseconds() === 0;
    const year = useUtc ? value.getUTCFullYear() : value.getFullYear();
    const month = String((useUtc ? value.getUTCMonth() : value.getMonth()) + 1).padStart(2, "0");
    const day = String(useUtc ? value.getUTCDate() : value.getDate()).padStart(2, "0");
    return `${String(year).padStart(4, "0")}-${month}-${day}`;
  }
  return String(value).slice(0, 10);
}

function dateValue(value: string): number {
  return new Date(`${value}T00:00:00Z`).getTime();
}

function big(value: string | number | null): bigint {
  return BigInt(value ?? 0);
}

async function readBusiness(
  tx: Tx,
  businessId: string,
  customerId: string,
): Promise<{ currency: string; mode: CustomerLedger["creditLimitMode"]; timezone: string }> {
  const rows = await tx.query<{ currency: string; credit_limit_mode: CustomerLedger["creditLimitMode"]; timezone: string }>(
    `select currency, credit_limit_mode, timezone from businesses where id = $1`,
    [businessId],
  );
  void customerId;
  return {
    currency: rows[0]?.currency ?? "AED",
    mode: (rows[0]?.credit_limit_mode ?? "warn") as CustomerLedger["creditLimitMode"],
    timezone: rows[0]?.timezone ?? "UTC",
  };
}

export async function getCustomerLedger(
  db: Db,
  context: PermissionContext,
  customerId: string,
  now = new Date(),
): Promise<CustomerLedger> {
  const customer = await getCustomer(db, context, customerId);

  return withTenant(db, context, async (tx) => {
    const business = await readBusiness(tx, context.businessId, customerId);
    const currency = business.currency;

    const invoices = await tx.query<{
      id: string;
      number: string | null;
      issue_date: Date | string;
      due_date: Date | string | null;
      total_minor: string;
      created_at: Date | string;
      paid_minor: string;
      credited_minor: string;
    }>(
      `select i.id, i.number, i.issue_date, i.due_date, i.total_minor, i.created_at,
              coalesce((select sum(case when a.direction = 'apply' then a.amount_minor else -a.amount_minor end)
                          from payment_allocations a where a.invoice_id = i.id), 0)::text as paid_minor,
              coalesce((select sum(cn.applied_to_invoice_minor)
                          from credit_notes cn where cn.invoice_id = i.id), 0)::text as credited_minor
         from invoices i
        where i.business_id = $1 and i.customer_id = $2 and i.finalized_at is not null`,
      [context.businessId, customerId],
    );

    const payments = await tx.query<{
      id: string;
      paid_on: Date | string;
      amount_minor: string;
      reference: string;
      method_name: string;
      reverses_payment_id: string | null;
      created_at: Date | string;
    }>(
      `select p.id, p.paid_on, p.amount_minor, p.reference, p.reverses_payment_id, p.created_at,
              coalesce(m.name, '') as method_name
         from payments p
         left join payment_methods m on m.business_id = p.business_id and m.id = p.method_id
        where p.business_id = $1 and p.customer_id = $2`,
      [context.businessId, customerId],
    );

    const credits = await tx.query<{
      id: string;
      number: string;
      issue_date: Date | string;
      total_minor: string;
      reason: string;
      invoice_id: string;
      created_at: Date | string;
    }>(
      // The invoice is the link that always exists; customer_id may be empty on
      // an older row, so the join decides, not the denormalised column.
      `select cn.id, cn.number, cn.issue_date, cn.total_minor, cn.reason, cn.invoice_id, cn.created_at
         from credit_notes cn
         join invoices i on i.business_id = cn.business_id and i.id = cn.invoice_id
        where cn.business_id = $1 and i.customer_id = $2`,
      [context.businessId, customerId],
    );

    const openings = await tx.query<{
      id: string;
      as_of_date: Date | string;
      amount_minor: string;
      reason: string;
      created_at: Date | string;
    }>(
      `select id, as_of_date, amount_minor, reason, created_at
         from customer_opening_balances
        where business_id = $1 and customer_id = $2`,
      [context.businessId, customerId],
    );

    const writeOffs = await tx.query<{
      id: string;
      written_off_on: Date | string;
      amount_minor: string;
      reason: string;
      reverses_write_off_id: string | null;
      created_at: Date | string;
    }>(
      `select id, written_off_on, amount_minor, reason, reverses_write_off_id, created_at
         from customer_write_offs
        where business_id = $1 and customer_id = $2`,
      [context.businessId, customerId],
    );

    const lines: RawLine[] = [];
    const openInvoices: OpenInvoice[] = [];
    let customerCredit = 0n;

    for (const invoice of invoices) {
      const total = big(invoice.total_minor);
      const paid = big(invoice.paid_minor);
      const credited = big(invoice.credited_minor);
      lines.push({
        id: `invoice-${invoice.id}`,
        date: isoDate(invoice.issue_date),
        kind: "invoice",
        description: `Invoice ${invoice.number ?? ""}`.trim(),
        reference: invoice.due_date ? `Due ${isoDate(invoice.due_date)}` : "",
        invoiceId: invoice.id,
        writeOffId: null,
        debitMinor: total,
        creditMinor: 0n,
        sortKey: invoice.created_at,
      });
      const open = total - paid - credited;
      if (open > 0n) {
        openInvoices.push({
          id: invoice.id,
          number: invoice.number,
          issueDate: isoDate(invoice.issue_date),
          dueDate: invoice.due_date ? isoDate(invoice.due_date) : null,
          totalMinor: total.toString(),
          balanceMinor: open.toString(),
        });
      }
    }

    for (const payment of payments) {
      const amount = big(payment.amount_minor);
      const isReversal = payment.reverses_payment_id !== null;
      lines.push({
        id: `payment-${payment.id}`,
        date: isoDate(payment.paid_on),
        kind: "payment",
        description: isReversal ? "Payment reversed" : "Payment received",
        reference: [payment.method_name, payment.reference].filter(Boolean).join(" · "),
        invoiceId: null,
        writeOffId: null,
        debitMinor: isReversal ? amount : 0n,
        creditMinor: isReversal ? 0n : amount,
        sortKey: payment.created_at,
      });
    }

    for (const note of credits) {
      lines.push({
        id: `credit-${note.id}`,
        date: isoDate(note.issue_date),
        kind: "credit_note",
        description: `Credit note ${note.number}`,
        reference: note.reason,
        invoiceId: note.invoice_id,
        writeOffId: null,
        debitMinor: 0n,
        creditMinor: big(note.total_minor),
        sortKey: note.created_at,
      });
    }

    for (const opening of openings) {
      lines.push({
        id: `opening-${opening.id}`,
        date: isoDate(opening.as_of_date),
        kind: "opening_balance",
        description: "Opening balance",
        reference: opening.reason,
        invoiceId: null,
        writeOffId: null,
        debitMinor: big(opening.amount_minor),
        creditMinor: 0n,
        sortKey: opening.created_at,
      });
    }

    for (const writeOff of writeOffs) {
      const amount = big(writeOff.amount_minor);
      const isReversal = writeOff.reverses_write_off_id !== null;
      lines.push({
        id: `writeoff-${writeOff.id}`,
        date: isoDate(writeOff.written_off_on),
        kind: isReversal ? "write_off_reversal" : "write_off",
        description: isReversal ? "Write-off reversed" : "Bad debt written off",
        reference: writeOff.reason,
        invoiceId: null,
        writeOffId: isReversal ? writeOff.reverses_write_off_id : writeOff.id,
        debitMinor: isReversal ? amount : 0n,
        creditMinor: isReversal ? 0n : amount,
        sortKey: writeOff.created_at,
      });
    }

    // Oldest first, so the running balance means something.
    lines.sort((left, right) => {
      const byDate = dateValue(left.date) - dateValue(right.date);
      if (byDate !== 0) return byDate;
      return new Date(left.sortKey).getTime() - new Date(right.sortKey).getTime();
    });

    let running = 0n;
    let totalDebit = 0n;
    let totalCredit = 0n;
    const entries: LedgerEntry[] = [];
    for (const line of lines) {
      running += line.debitMinor - line.creditMinor;
      totalDebit += line.debitMinor;
      totalCredit += line.creditMinor;
      entries.push({
        id: line.id,
        date: line.date,
        kind: line.kind,
        description: line.description,
        reference: line.reference,
        invoiceId: line.invoiceId,
        writeOffId: line.writeOffId,
        debitMinor: line.debitMinor.toString(),
        creditMinor: line.creditMinor.toString(),
        balanceMinor: running.toString(),
      });
    }
    if (running < 0n) customerCredit = -running;

    // A write-off is customer-level; allocate it to the oldest open invoices so
    // the statement does not keep showing a debt the business has given up on.
    let writtenOff = 0n;
    for (const writeOff of writeOffs) {
      const amount = big(writeOff.amount_minor);
      if (writeOff.reverses_write_off_id === null) writtenOff += amount;
      else writtenOff -= amount;
    }
    if (writtenOff > 0n) {
      openInvoices.sort((left, right) => (left.dueDate ?? left.issueDate).localeCompare(right.dueDate ?? right.issueDate));
      for (const invoice of openInvoices) {
        if (writtenOff <= 0n) break;
        const open = big(invoice.balanceMinor);
        const taken = open < writtenOff ? open : writtenOff;
        invoice.balanceMinor = (open - taken).toString();
        writtenOff -= taken;
      }
    }
    const stillOpen = openInvoices.filter((invoice) => big(invoice.balanceMinor) > 0n);
    openInvoices.length = 0;
    openInvoices.push(...stillOpen);

    const buckets = [
      { label: "Current", minor: 0n },
      { label: "1–30 days", minor: 0n },
      { label: "31–60 days", minor: 0n },
      { label: "61–90 days", minor: 0n },
      { label: "Over 90 days", minor: 0n },
    ];
    const today = new Date(`${localDateIn(business.timezone, now)}T00:00:00Z`).getTime();
    for (const invoice of openInvoices) {
      const due = invoice.dueDate ? new Date(`${invoice.dueDate}T00:00:00Z`).getTime() : today;
      const lateDays = Math.floor((today - due) / 86_400_000);
      const index = lateDays <= 0 ? 0 : lateDays <= 30 ? 1 : lateDays <= 60 ? 2 : lateDays <= 90 ? 3 : 4;
      buckets[index]!.minor += big(invoice.balanceMinor);
    }
    // An opening balance is debt brought over from a notebook. It ages from its
    // own date, so the ageing total equals the receivable the ledger carries.
    for (const opening of openings) {
      const due = new Date(`${isoDate(opening.as_of_date)}T00:00:00Z`).getTime();
      const lateDays = Math.floor((today - due) / 86_400_000);
      const index = lateDays <= 0 ? 0 : lateDays <= 30 ? 1 : lateDays <= 60 ? 2 : lateDays <= 90 ? 3 : 4;
      buckets[index]!.minor += big(opening.amount_minor);
    }
    const ageingTotal = buckets.reduce((sum, bucket) => sum + bucket.minor, 0n);

    const paymentDates = payments
      .filter((payment) => payment.reverses_payment_id === null)
      .map((payment) => isoDate(payment.paid_on))
      .sort();

    return {
      customer,
      currency,
      balanceMinor: running.toString(),
      balanceLabel: `${currency} ${formatMoney(running, currency)}`,
      customerCreditMinor: customerCredit.toString(),
      creditLimitMinor: customer.creditLimitMinor,
      creditLimitMode: business.mode,
      lastPaymentDate: paymentDates.length ? paymentDates[paymentDates.length - 1]! : null,
      totalDebitMinor: totalDebit.toString(),
      totalCreditMinor: totalCredit.toString(),
      openInvoices: openInvoices.sort((left, right) => (left.dueDate ?? "").localeCompare(right.dueDate ?? "")),
      ageing: buckets.map((bucket) => ({ label: bucket.label, minor: bucket.minor.toString() })),
      ageingTotalMinor: ageingTotal.toString(),
      entries: entries.reverse(),
      generatedAt: now.toISOString(),
    };
  });
}
