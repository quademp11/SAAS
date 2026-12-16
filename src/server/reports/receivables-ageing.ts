/**
 * Receivables ageing as of the report period's end date.
 *
 * Balances come from the documents, never a stored total: finalized invoices
 * issued on or before the as-of date, less payments and credit notes dated on or
 * before it, plus opening balances, less write-offs. Each open item is bucketed
 * by how many days it is past its due date (an opening balance ages from its
 * own date). A write-off reduces the customer's oldest open invoices first,
 * then any opening balance; any excess reduces the Current column, so the
 * report total always equals the receivable account (1100) as of that date.
 */

import { daysBetween } from "@/domain/report-period";
import { defineReport } from "./definition";

export type ReceivablesAgeingRow = {
  customer: string;
  current: string;
  days1to30: string;
  days31to60: string;
  days61to90: string;
  over90: string;
  total: string;
};

type BucketKey = "current" | "days1to30" | "days31to60" | "days61to90" | "over90";

type OpenInvoiceRow = {
  customer_id: string;
  due_date: string;
  open_minor: string;
};

type OpeningRow = {
  customer_id: string;
  as_of_date: string;
  amount_minor: string;
};

type WriteOffRow = {
  customer_id: string;
  written_off_minor: string;
};

type CustomerRow = {
  id: string;
  name: string;
};

type CustomerState = {
  id: string;
  buckets: Record<BucketKey, bigint>;
  invoices: { dueDate: string; open: bigint }[];
  openings: { date: string; amount: bigint }[];
  writtenOff: bigint;
};

function bucketFor(asOf: string, dueDate: string): BucketKey {
  const lateDays = daysBetween(dueDate, asOf);
  if (lateDays <= 0) return "current";
  if (lateDays <= 30) return "days1to30";
  if (lateDays <= 60) return "days31to60";
  if (lateDays <= 90) return "days61to90";
  return "over90";
}

function emptyState(id: string): CustomerState {
  return {
    id,
    buckets: { current: 0n, days1to30: 0n, days31to60: 0n, days61to90: 0n, over90: 0n },
    invoices: [],
    openings: [],
    writtenOff: 0n,
  };
}

export const receivablesAgeingReport = defineReport<ReceivablesAgeingRow>({
  id: "receivables_ageing",
  title: "Receivables ageing",
  description: "What customers owe at the end of the period, placed in ageing buckets by due date.",
  permission: "business.read",
  filters: [],
  columns: [
    { key: "customer", label: "Customer", kind: "text", width: 150 },
    { key: "current", label: "Current", kind: "money" },
    { key: "days1to30", label: "1-30 days", kind: "money" },
    { key: "days31to60", label: "31-60 days", kind: "money" },
    { key: "days61to90", label: "61-90 days", kind: "money" },
    { key: "over90", label: "Over 90 days", kind: "money" },
    { key: "total", label: "Total", kind: "money" },
  ],
  totals: ["current", "days1to30", "days31to60", "days61to90", "over90", "total"],
  run: async ({ tx, businessId, period }) => {
    const asOf = period.to;

    const invoiceRows = await tx.query<OpenInvoiceRow>(
      `select coalesce(i.customer_id::text, '') as customer_id,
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
        where i.business_id = $1
          and i.finalized_at is not null
          and i.issue_date <= $2::date`,
      [businessId, asOf],
    );

    const openingRows = await tx.query<OpeningRow>(
      `select customer_id::text as customer_id,
              to_char(as_of_date, 'YYYY-MM-DD') as as_of_date,
              amount_minor::text as amount_minor
         from customer_opening_balances
        where business_id = $1 and as_of_date <= $2::date`,
      [businessId, asOf],
    );

    const writeOffRows = await tx.query<WriteOffRow>(
      `select customer_id::text as customer_id,
              coalesce(sum(case when reverses_write_off_id is null then amount_minor else -amount_minor end), 0)::text as written_off_minor
         from customer_write_offs
        where business_id = $1 and written_off_on <= $2::date
        group by customer_id`,
      [businessId, asOf],
    );

    const customerRows = await tx.query<CustomerRow>(
      `select id::text as id, name from customers where business_id = $1`,
      [businessId],
    );
    const names = new Map(customerRows.map((row) => [String(row.id), String(row.name)]));
    const states = new Map<string, CustomerState>();
    const stateFor = (id: string): CustomerState => {
      let state = states.get(id);
      if (!state) {
        state = emptyState(id);
        states.set(id, state);
      }
      return state;
    };

    for (const row of invoiceRows) {
      const open = BigInt(row.open_minor);
      if (open <= 0n) continue;
      stateFor(String(row.customer_id)).invoices.push({ dueDate: String(row.due_date), open });
    }
    for (const row of openingRows) {
      const amount = BigInt(row.amount_minor);
      if (amount <= 0n) continue;
      stateFor(String(row.customer_id)).openings.push({ date: String(row.as_of_date), amount });
    }
    for (const row of writeOffRows) {
      const writtenOff = BigInt(row.written_off_minor);
      if (writtenOff === 0n) continue;
      stateFor(String(row.customer_id)).writtenOff = writtenOff;
    }

    const rows: ReceivablesAgeingRow[] = [];
    for (const state of states.values()) {
      // A write-off hits the oldest open invoices first, then opening balances.
      let remaining = state.writtenOff > 0n ? state.writtenOff : 0n;
      const invoices = [...state.invoices].sort((left, right) => left.dueDate.localeCompare(right.dueDate));
      for (const invoice of invoices) {
        if (remaining <= 0n) break;
        const take = invoice.open < remaining ? invoice.open : remaining;
        invoice.open -= take;
        remaining -= take;
      }
      const openings = [...state.openings].sort((left, right) => left.date.localeCompare(right.date));
      for (const opening of openings) {
        if (remaining <= 0n) break;
        const take = opening.amount < remaining ? opening.amount : remaining;
        opening.amount -= take;
        remaining -= take;
      }
      if (remaining > 0n) state.buckets.current -= remaining;

      for (const invoice of invoices) {
        if (invoice.open > 0n) state.buckets[bucketFor(asOf, invoice.dueDate)] += invoice.open;
      }
      for (const opening of openings) {
        if (opening.amount > 0n) state.buckets[bucketFor(asOf, opening.date)] += opening.amount;
      }

      const total =
        state.buckets.current +
        state.buckets.days1to30 +
        state.buckets.days31to60 +
        state.buckets.days61to90 +
        state.buckets.over90;
      if (total === 0n) continue;
      const name = names.get(state.id) ?? "";
      rows.push({
        customer: name || "(No customer)",
        current: state.buckets.current.toString(),
        days1to30: state.buckets.days1to30.toString(),
        days31to60: state.buckets.days31to60.toString(),
        days61to90: state.buckets.days61to90.toString(),
        over90: state.buckets.over90.toString(),
        total: total.toString(),
      });
    }

    rows.sort((left, right) => left.customer.localeCompare(right.customer));

    return {
      rows,
      notes: [
        `Balances are aged as of ${asOf}. Current means not yet due.`,
        "A write-off reduces the customer's oldest open invoices first, then any opening balance; any excess reduces Current.",
      ],
    };
  },
});
