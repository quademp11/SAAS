/**
 * Drill-down from a report row to the documents behind it.
 *
 * The screen sends the row's first cell (the day for sales, the customer for
 * ageing) plus the same period and filter query. The service runs the report
 * again to authorize the caller and resolve the period, then reads the
 * underlying invoices, credit notes and opening balances. Nothing is stored.
 */

import { formatMoney } from "@/domain/money";
import { withTenant, type Db } from "../db";
import { ValidationError } from "../errors";
import type { PermissionContext } from "../rbac";
import type { ReportDefinition, ReportId, ReportRow } from "./definition";
import { receivablesAgeingReport } from "./receivables-ageing";
import { runReport, type RunReportOptions } from "./runner";
import { salesSummaryReport } from "./sales-summary";

export type DrillDownDocument = {
  kind: "invoice" | "credit_note" | "opening_balance";
  id: string;
  number: string;
  date: string;
  dueDate: string | null;
  party: string;
  /** Positive document amount in minor units; the label is signed for credit notes. */
  amountMinor: string;
  amountLabel: string;
  href: string | null;
};

export type DrillDownResult = {
  reportId: ReportId;
  row: string;
  from: string;
  to: string;
  currency: string;
  documents: DrillDownDocument[];
  /** Signed total: credit notes subtract for sales; opening balances add for ageing. */
  totalMinor: string;
  totalLabel: string;
};

export function supportsDrillDown(id: ReportId): boolean {
  return id === "sales_summary" || id === "receivables_ageing";
}

type DayInvoiceRow = { id: string; number: string; issue_date: string; party: string; total_minor: string };
type DayCreditRow = { id: string; number: string; issue_date: string; party: string; total_minor: string };
type OpenInvoiceRow = {
  id: string;
  number: string;
  customer_id: string;
  issue_date: string;
  due_date: string;
  open_minor: string;
};
type OpeningRow = {
  id: string;
  customer_id: string;
  as_of_date: string;
  amount_minor: string;
};
type WriteOffRow = { customer_id: string; written_off_minor: string };

async function salesDrillDown(
  db: Db,
  context: PermissionContext,
  definition: ReportDefinition<ReportRow>,
  options: RunReportOptions,
  row: string,
): Promise<DrillDownResult> {
  const report = await runReport(db, context, definition, options);
  const match = report.rows.find((cells) => cells[0]?.text === row);
  if (!match) throw new ValidationError("That row is not in the report");

  const data = await withTenant(db, context, async (tx) => {
    const invoices = await tx.query<DayInvoiceRow>(
      `select i.id::text as id, coalesce(i.number, '') as number,
              to_char(i.issue_date, 'YYYY-MM-DD') as issue_date,
              coalesce(nullif(c.name, ''), nullif(i.customer_name, ''), '(No customer)') as party,
              i.total_minor::text as total_minor
         from invoices i
         left join customers c on c.business_id = i.business_id and c.id = i.customer_id
        where i.business_id = $1 and i.finalized_at is not null and i.issue_date = $2::date
        order by i.number asc, i.id asc`,
      [context.businessId, report.period.from === report.period.to ? row : row],
    );
    const credits = await tx.query<DayCreditRow>(
      `select cn.id::text as id, cn.number,
              to_char(cn.issue_date, 'YYYY-MM-DD') as issue_date,
              coalesce(nullif(c.name, ''), nullif(i.customer_name, ''), '(No customer)') as party,
              cn.total_minor::text as total_minor
         from credit_notes cn
         left join customers c on c.business_id = cn.business_id and c.id = cn.customer_id
         left join invoices i on i.business_id = cn.business_id and i.id = cn.invoice_id
        where cn.business_id = $1 and cn.issue_date = $2::date
        order by cn.number asc, cn.id asc`,
      [context.businessId, row],
    );
    return { invoices, credits };
  });

  const docs: DrillDownDocument[] = [];
  let signed = 0n;
  for (const invoice of data.invoices) {
    const amount = BigInt(invoice.total_minor);
    signed += amount;
    docs.push({
      kind: "invoice",
      id: String(invoice.id),
      number: String(invoice.number),
      date: String(invoice.issue_date),
      dueDate: null,
      party: String(invoice.party),
      amountMinor: amount.toString(),
      amountLabel: formatMoney(amount, report.currency),
      href: `/sales/${invoice.id}`,
    });
  }
  for (const credit of data.credits) {
    const amount = BigInt(credit.total_minor);
    signed -= amount;
    docs.push({
      kind: "credit_note",
      id: String(credit.id),
      number: String(credit.number),
      date: String(credit.issue_date),
      dueDate: null,
      party: String(credit.party),
      amountMinor: amount.toString(),
      amountLabel: formatMoney(-amount, report.currency),
      href: null,
    });
  }
  docs.sort((left, right) => left.date.localeCompare(right.date) || left.number.localeCompare(right.number));
  return {
    reportId: report.id,
    row,
    from: report.period.from,
    to: report.period.to,
    currency: report.currency,
    documents: docs,
    totalMinor: signed.toString(),
    totalLabel: formatMoney(signed, report.currency),
  };
}

async function ageingDrillDown(
  db: Db,
  context: PermissionContext,
  definition: ReportDefinition<ReportRow>,
  options: RunReportOptions,
  row: string,
): Promise<DrillDownResult> {
  const report = await runReport(db, context, definition, options);
  const match = report.rows.find((cells) => cells[0]?.text === row);
  if (!match) throw new ValidationError("That row is not in the report");
  const asOf = report.period.to;
  const noCustomer = row === "(No customer)";

  const data = await withTenant(db, context, async (tx) => {
    let customerIds: string[] = [];
    if (!noCustomer) {
      const found = await tx.query<{ id: string }>(
        `select id::text as id from customers where business_id = $1 and name = $2`,
        [context.businessId, row],
      );
      customerIds = found.map((entry) => String(entry.id));
      if (customerIds.length === 0) throw new ValidationError("Customer not found for this row");
    }

    const invoices = await tx.query<OpenInvoiceRow>(
      `select i.id::text as id, coalesce(i.number, '') as number,
              coalesce(i.customer_id::text, '') as customer_id,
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
        where i.business_id = $1 and i.finalized_at is not null and i.issue_date <= $2::date
          and (($3::boolean and i.customer_id is null) or (not $3::boolean and i.customer_id = any($4::uuid[])))`,
      [context.businessId, asOf, noCustomer, customerIds],
    );

    const openings = noCustomer
      ? []
      : await tx.query<OpeningRow>(
          `select o.id::text as id, o.customer_id::text as customer_id,
                  to_char(o.as_of_date, 'YYYY-MM-DD') as as_of_date,
                  o.amount_minor::text as amount_minor
             from customer_opening_balances o
            where o.business_id = $1 and o.as_of_date <= $2::date
              and o.customer_id = any($3::uuid[])`,
          [context.businessId, asOf, customerIds],
        );

    const writeOffs = await tx.query<WriteOffRow>(
      `select coalesce(customer_id::text, '') as customer_id,
              coalesce(sum(case when reverses_write_off_id is null then amount_minor else -amount_minor end), 0)::text as written_off_minor
         from customer_write_offs
        where business_id = $1 and written_off_on <= $2::date and customer_id is not null
        group by customer_id`,
      [context.businessId, asOf],
    );
    return { invoices, openings, writeOffs };
  });

  type WorkingInvoice = {
    id: string;
    number: string;
    customerId: string;
    issueDate: string;
    dueDate: string;
    open: bigint;
  };
  type WorkingOpening = { id: string; customerId: string; date: string; amount: bigint };

  const invoicesByCustomer = new Map<string, WorkingInvoice[]>();
  for (const invoice of data.invoices) {
    const open = BigInt(invoice.open_minor);
    if (open <= 0n) continue;
    const key = String(invoice.customer_id);
    const list = invoicesByCustomer.get(key) ?? [];
    list.push({
      id: String(invoice.id),
      number: String(invoice.number),
      customerId: key,
      issueDate: String(invoice.issue_date),
      dueDate: String(invoice.due_date),
      open,
    });
    invoicesByCustomer.set(key, list);
  }
  const openingsByCustomer = new Map<string, WorkingOpening[]>();
  for (const opening of data.openings) {
    const amount = BigInt(opening.amount_minor);
    if (amount <= 0n) continue;
    const key = String(opening.customer_id);
    const list = openingsByCustomer.get(key) ?? [];
    list.push({
      id: String(opening.id),
      customerId: key,
      date: String(opening.as_of_date),
      amount,
    });
    openingsByCustomer.set(key, list);
  }
  const writtenOff = new Map<string, bigint>();
  for (const row of data.writeOffs) {
    const amount = BigInt(row.written_off_minor);
    if (amount !== 0n) writtenOff.set(String(row.customer_id), amount);
  }

  const docs: DrillDownDocument[] = [];
  let total = 0n;
  for (const [customerKey, invoices] of invoicesByCustomer) {
    let remaining = writtenOff.get(customerKey) ?? 0n;
    invoices.sort((left, right) => left.dueDate.localeCompare(right.dueDate) || left.id.localeCompare(right.id));
    for (const invoice of invoices) {
      if (remaining <= 0n) break;
      const take = invoice.open < remaining ? invoice.open : remaining;
      invoice.open -= take;
      remaining -= take;
    }
    const openings = openingsByCustomer.get(customerKey) ?? [];
    openings.sort((left, right) => left.date.localeCompare(right.date) || left.id.localeCompare(right.id));
    for (const opening of openings) {
      if (remaining <= 0n) break;
      const take = opening.amount < remaining ? opening.amount : remaining;
      opening.amount -= take;
      remaining -= take;
    }
    for (const invoice of invoices) {
      if (invoice.open <= 0n) continue;
      total += invoice.open;
      docs.push({
        kind: "invoice",
        id: invoice.id,
        number: invoice.number,
        date: invoice.issueDate,
        dueDate: invoice.dueDate,
        party: row,
        amountMinor: invoice.open.toString(),
        amountLabel: formatMoney(invoice.open, report.currency),
        href: `/sales/${invoice.id}`,
      });
    }
    for (const opening of openings) {
      if (opening.amount <= 0n) continue;
      total += opening.amount;
      docs.push({
        kind: "opening_balance",
        id: opening.id,
        number: "Opening balance",
        date: opening.date,
        dueDate: null,
        party: row,
        amountMinor: opening.amount.toString(),
        amountLabel: formatMoney(opening.amount, report.currency),
        href: opening.customerId ? `/customers/${opening.customerId}` : null,
      });
    }
  }
  docs.sort(
    (left, right) =>
      left.date.localeCompare(right.date) ||
      left.kind.localeCompare(right.kind) ||
      left.number.localeCompare(right.number),
  );
  return {
    reportId: report.id,
    row,
    from: report.period.from,
    to: report.period.to,
    currency: report.currency,
    documents: docs,
    totalMinor: total.toString(),
    totalLabel: formatMoney(total, report.currency),
  };
}

export async function drillDownReport(
  db: Db,
  context: PermissionContext,
  definition: ReportDefinition<ReportRow>,
  options: RunReportOptions,
  row: string,
): Promise<DrillDownResult> {
  if (!row.trim()) throw new ValidationError("Choose a row to drill down");
  if (definition.id === "sales_summary") {
    return salesDrillDown(db, context, definition, options, row);
  }
  if (definition.id === "receivables_ageing") {
    return ageingDrillDown(db, context, definition, options, row);
  }
  throw new ValidationError("Drill-down is not available for this report");
}

export { receivablesAgeingReport, salesSummaryReport };
