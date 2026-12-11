/**
 * One customer's statement, read from the documents rather than a stored balance.
 *
 * The balance is never a column: it is invoices charged (debit) minus payments
 * received and credit notes issued (credit). An unallocated payment or a credit
 * note above what the customer owed therefore shows as an account in credit,
 * and the figure here matches the sum still open on the invoice list.
 */

import { formatMoney } from "@/domain/money";
import { getCustomer, type Customer } from "./customers";
import { withTenant, type Db, type Tx } from "./db";
import type { PermissionContext } from "./rbac";

export type LedgerEntry = {
  id: string;
  date: string;
  kind: "invoice" | "payment" | "credit_note";
  description: string;
  reference: string;
  invoiceId: string | null;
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
  totalDebitMinor: string;
  totalCreditMinor: string;
  openInvoices: OpenInvoice[];
  ageing: { label: string; minor: string }[];
  entries: LedgerEntry[];
};

type RawLine = {
  id: string;
  date: string;
  kind: LedgerEntry["kind"];
  description: string;
  reference: string;
  invoiceId: string | null;
  debitMinor: bigint;
  creditMinor: bigint;
  sortKey: string | Date;
};

function isoDate(value: Date | string | null): string {
  if (!value) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function dateValue(value: Date | string): number {
  return new Date(`${isoDate(value)}T00:00:00Z`).getTime();
}

function big(value: string | number | null): bigint {
  return BigInt(value ?? 0);
}

async function readCurrency(tx: Tx, businessId: string): Promise<string> {
  const rows = await tx.query<{ currency: string }>(`select currency from businesses where id = $1`, [businessId]);
  return rows[0]?.currency ?? "AED";
}

export async function getCustomerLedger(
  db: Db,
  context: PermissionContext,
  customerId: string,
  now = new Date(),
): Promise<CustomerLedger> {
  const customer = await getCustomer(db, context, customerId);

  return withTenant(db, context, async (tx) => {
    const currency = await readCurrency(tx, context.businessId);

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
        debitMinor: isReversal ? amount : 0n,
        creditMinor: isReversal ? 0n : amount,
        sortKey: payment.created_at,
      });
    }

    for (const note of credits) {
      const amount = big(note.total_minor);
      lines.push({
        id: `credit-${note.id}`,
        date: isoDate(note.issue_date),
        kind: "credit_note",
        description: `Credit note ${note.number}`,
        reference: note.reason,
        invoiceId: note.invoice_id,
        debitMinor: 0n,
        creditMinor: amount,
        sortKey: note.created_at,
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
        debitMinor: line.debitMinor.toString(),
        creditMinor: line.creditMinor.toString(),
        balanceMinor: running.toString(),
      });
    }
    if (running < 0n) customerCredit = -running;

    const buckets = [
      { label: "Not due", minor: 0n },
      { label: "1–30 days", minor: 0n },
      { label: "31–60 days", minor: 0n },
      { label: "Over 60 days", minor: 0n },
    ];
    const today = new Date(`${now.toISOString().slice(0, 10)}T00:00:00Z`).getTime();
    for (const invoice of openInvoices) {
      const due = invoice.dueDate ? new Date(`${invoice.dueDate}T00:00:00Z`).getTime() : today;
      const lateDays = Math.floor((today - due) / 86_400_000);
      const index = lateDays <= 0 ? 0 : lateDays <= 30 ? 1 : lateDays <= 60 ? 2 : 3;
      buckets[index]!.minor += big(invoice.balanceMinor);
    }

    return {
      customer,
      currency,
      balanceMinor: running.toString(),
      balanceLabel: `${currency} ${formatMoney(running, currency)}`,
      customerCreditMinor: customerCredit.toString(),
      creditLimitMinor: customer.creditLimitMinor,
      totalDebitMinor: totalDebit.toString(),
      totalCreditMinor: totalCredit.toString(),
      openInvoices: openInvoices.sort((left, right) => (left.dueDate ?? "").localeCompare(right.dueDate ?? "")),
      ageing: buckets.map((bucket) => ({ label: bucket.label, minor: bucket.minor.toString() })),
      entries: entries.reverse(),
    };
  });
}
