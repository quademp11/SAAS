/**
 * Sales summary: finalized invoices minus credit notes, grouped by each
 * document's own issue date (a business calendar date), for the report period.
 *
 * Drafts never count. A credit note is subtracted on its issue date, which can
 * be a later period than the invoice it credits. The totals are summed by the
 * runner from these rows, so the total line can never drift from the detail.
 */

import { defineReport } from "./definition";

export type SalesSummaryRow = {
  day: string;
  invoices: number;
  netSales: string;
  tax: string;
  grossSales: string;
  creditNotes: number;
  creditNet: string;
  creditTax: string;
  creditTotal: string;
  netAfterCredits: string;
};

type AggregateRow = {
  day: string;
  invoices: number;
  net_sales: string;
  tax: string;
  gross_sales: string;
  credit_notes: number;
  credit_net: string;
  credit_tax: string;
  credit_total: string;
};

export const salesSummaryReport = defineReport<SalesSummaryRow>({
  id: "sales_summary",
  title: "Sales summary",
  description: "Finalized invoices and the credit notes issued in the period, day by day.",
  permission: "business.read",
  filters: [],
  columns: [
    { key: "day", label: "Date", kind: "date", width: 74 },
    { key: "invoices", label: "Invoices", kind: "number" },
    { key: "netSales", label: "Net sales", kind: "money" },
    { key: "tax", label: "Tax", kind: "money" },
    { key: "grossSales", label: "Gross sales", kind: "money" },
    { key: "creditNotes", label: "Credit notes", kind: "number" },
    { key: "creditNet", label: "Credit note net", kind: "money" },
    { key: "creditTax", label: "Credit note tax", kind: "money" },
    { key: "creditTotal", label: "Credit total", kind: "money" },
    { key: "netAfterCredits", label: "Net after credits", kind: "money" },
  ],
  totals: [
    "invoices",
    "netSales",
    "tax",
    "grossSales",
    "creditNotes",
    "creditNet",
    "creditTax",
    "creditTotal",
    "netAfterCredits",
  ],
  run: async ({ tx, businessId, period }) => {
    const aggregates = await tx.query<AggregateRow>(
      `with inv as (
         select to_char(issue_date, 'YYYY-MM-DD') as day,
                count(*)::int as invoices,
                coalesce(sum(net_minor), 0)::text as net_sales,
                coalesce(sum(tax_minor), 0)::text as tax,
                coalesce(sum(total_minor), 0)::text as gross_sales
           from invoices
          where business_id = $1
            and finalized_at is not null
            and issue_date >= $2::date
            and issue_date <= $3::date
          group by issue_date
       ),
       cn as (
         select to_char(issue_date, 'YYYY-MM-DD') as day,
                count(*)::int as credit_notes,
                coalesce(sum(net_minor), 0)::text as credit_net,
                coalesce(sum(tax_minor), 0)::text as credit_tax,
                coalesce(sum(total_minor), 0)::text as credit_total
           from credit_notes
          where business_id = $1
            and issue_date >= $2::date
            and issue_date <= $3::date
          group by issue_date
       )
       select coalesce(inv.day, cn.day) as day,
              coalesce(inv.invoices, 0)::int as invoices,
              coalesce(inv.net_sales, '0') as net_sales,
              coalesce(inv.tax, '0') as tax,
              coalesce(inv.gross_sales, '0') as gross_sales,
              coalesce(cn.credit_notes, 0)::int as credit_notes,
              coalesce(cn.credit_net, '0') as credit_net,
              coalesce(cn.credit_tax, '0') as credit_tax,
              coalesce(cn.credit_total, '0') as credit_total
         from inv
         full outer join cn on cn.day = inv.day
        order by day asc`,
      [businessId, period.from, period.to],
    );

    const rows: SalesSummaryRow[] = aggregates.map((row) => ({
      day: String(row.day),
      invoices: Number(row.invoices),
      netSales: String(row.net_sales),
      tax: String(row.tax),
      grossSales: String(row.gross_sales),
      creditNotes: Number(row.credit_notes),
      creditNet: String(row.credit_net),
      creditTax: String(row.credit_tax),
      creditTotal: String(row.credit_total),
      netAfterCredits: (BigInt(row.gross_sales) - BigInt(row.credit_total)).toString(),
    }));

    return {
      rows,
      notes: [
        "Sales are counted on each document's issue date in the business time zone. A credit note is subtracted on its own issue date.",
      ],
    };
  },
});
