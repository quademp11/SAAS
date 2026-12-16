/**
 * Overdue invoices as of the report period's end date.
 *
 * An invoice is overdue when it is finalized, has an open balance, and its due
 * date (or its issue date when it has no due date) is before the as-of date.
 * Payments and credit notes dated on or before the as-of date reduce the open
 * balance. A write-off is placed against the customer's oldest open invoices
 * first, the same order the receivables ageing report uses, so a written-off
 * invoice does not look collectable here.
 */

import { daysBetween } from "@/domain/report-period";
import { defineReport } from "./definition";

export type OverdueInvoicesRow = {
  invoice: string;
  customer: string;
  issueDate: string;
  dueDate: string;
  daysOverdue: number;
  open: string;
};

type OpenInvoiceRow = {
  id: string;
  invoice_number: string;
  customer_id: string;
  customer_name: string;
  issue_date: string;
  due_date: string;
  open_minor: string;
};

type WriteOffRow = { customer_id: string; written_off_minor: string };

type WorkingInvoice = {
  id: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  issueDate: string;
  dueDate: string;
  open: bigint;
};

export const overdueInvoicesReport = defineReport<OverdueInvoicesRow>({
  id: "overdue_invoices",
  title: "Overdue invoices",
  description: "Open invoices whose due date is before the end of the period.",
  permission: "business.read",
  filters: [],
  columns: [
    { key: "invoice", label: "Invoice", kind: "text", width: 74 },
    { key: "customer", label: "Customer", kind: "text", width: 130 },
    { key: "issueDate", label: "Issued", kind: "date", width: 74 },
    { key: "dueDate", label: "Due", kind: "date", width: 74 },
    { key: "daysOverdue", label: "Days overdue", kind: "number", width: 62 },
    { key: "open", label: "Open balance", kind: "money" },
  ],
  totals: ["open"],
  run: async ({ tx, businessId, period }) => {
    const asOf = period.to;
    const invoiceRows = await tx.query<OpenInvoiceRow>(
      `select i.id::text as id,
              coalesce(i.number, '') as invoice_number,
              coalesce(i.customer_id::text, '') as customer_id,
              coalesce(nullif(c.name, ''), nullif(i.customer_name, ''), '(No customer)') as customer_name,
              to_char(i.issue_date, 'YYYY-MM-DD') as issue_date,
              to_char(coalesce(i.due_date, i.issue_date), 'YYYY-MM-DD') as due_date,
              greatest(
                i.total_minor
                - coalesce((select sum(case when a.direction = 'apply' then a.amount_minor else -a.amount_minor end)
                              from payment_allocations a
                              join payments p on p.business_id = a.business_id and p.id = a.payment_id
                             where a.invoice_id = i.id and p.paid_on <= $2::date), 0)
                - coalesce((select sum(cn.applied_to_invoice_minor)
                              from credit_notes cn
                             where cn.invoice_id = i.id and cn.issue_date <= $2::date), 0),
                0
              )::text as open_minor
         from invoices i
         left join customers c on c.business_id = i.business_id and c.id = i.customer_id
        where i.business_id = $1
          and i.finalized_at is not null
          and i.issue_date <= $2::date`,
      [businessId, asOf],
    );

    const writeOffRows = await tx.query<WriteOffRow>(
      `select coalesce(customer_id::text, '') as customer_id,
              coalesce(sum(case when reverses_write_off_id is null then amount_minor else -amount_minor end), 0)::text as written_off_minor
         from customer_write_offs
        where business_id = $1 and written_off_on <= $2::date
        group by customer_id`,
      [businessId, asOf],
    );

    const invoices: WorkingInvoice[] = [];
    for (const row of invoiceRows) {
      const open = BigInt(row.open_minor);
      if (open <= 0n) continue;
      invoices.push({
        id: String(row.id),
        invoiceNumber: String(row.invoice_number),
        customerId: String(row.customer_id),
        customerName: String(row.customer_name),
        issueDate: String(row.issue_date),
        dueDate: String(row.due_date),
        open,
      });
    }

    const writtenOff = new Map<string, bigint>();
    for (const row of writeOffRows) {
      const amount = BigInt(row.written_off_minor);
      if (amount !== 0n) writtenOff.set(String(row.customer_id), amount);
    }

    const byCustomer = new Map<string, WorkingInvoice[]>();
    for (const invoice of invoices) {
      const list = byCustomer.get(invoice.customerId) ?? [];
      list.push(invoice);
      byCustomer.set(invoice.customerId, list);
    }
    for (const [customerId, list] of byCustomer) {
      let remaining = writtenOff.get(customerId) ?? 0n;
      if (remaining <= 0n) continue;
      list.sort((left, right) => left.dueDate.localeCompare(right.dueDate) || left.id.localeCompare(right.id));
      for (const invoice of list) {
        if (remaining <= 0n) break;
        const take = invoice.open < remaining ? invoice.open : remaining;
        invoice.open -= take;
        remaining -= take;
      }
    }

    const overdue: OverdueInvoicesRow[] = [];
    for (const invoice of invoices) {
      if (invoice.open <= 0n) continue;
      const lateDays = daysBetween(invoice.dueDate, asOf);
      if (lateDays <= 0) continue;
      overdue.push({
        invoice: invoice.invoiceNumber || "(Draft number)",
        customer: invoice.customerName,
        issueDate: invoice.issueDate,
        dueDate: invoice.dueDate,
        daysOverdue: lateDays,
        open: invoice.open.toString(),
      });
    }
    overdue.sort(
      (left, right) =>
        left.dueDate.localeCompare(right.dueDate) ||
        left.customer.localeCompare(right.customer) ||
        left.invoice.localeCompare(right.invoice),
    );

    return {
      rows: overdue,
      notes: [
        `Overdue as of ${asOf}: the due date is before that date. Payments and credit notes dated on or before it reduce the open balance.`,
        "A write-off reduces the customer's oldest open invoices first, the same order the receivables ageing report uses.",
      ],
    };
  },
});
