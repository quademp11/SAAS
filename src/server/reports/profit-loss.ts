/**
 * Profit and loss, accrual basis.
 *
 * Revenue, cost of goods sold and expenses are read from the journal for the
 * report period, so a customer payment or a transfer never counts as revenue or
 * an expense. Cost of goods comes from the product cost snapshotted on each
 * finalized invoice line (and reversed on a credit note line); only lines whose
 * product has a cost contribute.
 */

import { defineReport } from "./definition";

export type ProfitLossRow = {
  key: string;
  line: string;
  amount: string | null;
  detail: string;
};

type JournalTotalRow = { revenue: string; cogs: string; expenses: string };

export const profitLossReport = defineReport<ProfitLossRow>({
  id: "profit_loss",
  title: "Profit and loss",
  description: "Accrual-basis revenue, cost of goods and expenses for the period.",
  permission: "ledger.read",
  filters: [],
  columns: [
    { key: "line", label: "Line", kind: "text", width: 180 },
    { key: "amount", label: "Amount", kind: "money" },
    { key: "detail", label: "Detail", kind: "text", width: 220 },
  ],
  totals: [],
  run: async ({ tx, businessId, period }) => {
    const totals = await tx.query<JournalTotalRow>(
      `select
         coalesce((select sum(l.credit_minor - l.debit_minor)
                     from journal_lines l
                     join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
                     join accounts a on a.business_id = l.business_id and a.id = l.account_id
                    where l.business_id = $1 and a.type = 'revenue'
                      and e.entry_date >= $2::date and e.entry_date <= $3::date), 0)::text as revenue,
         coalesce((select sum(l.debit_minor - l.credit_minor)
                     from journal_lines l
                     join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
                     join accounts a on a.business_id = l.business_id and a.id = l.account_id
                    where l.business_id = $1 and a.type = 'expense' and a.code = '5000'
                      and e.entry_date >= $2::date and e.entry_date <= $3::date), 0)::text as cogs,
         coalesce((select sum(l.debit_minor - l.credit_minor)
                     from journal_lines l
                     join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
                     join accounts a on a.business_id = l.business_id and a.id = l.account_id
                    where l.business_id = $1 and a.type = 'expense' and a.code <> '5000'
                      and e.entry_date >= $2::date and e.entry_date <= $3::date), 0)::text as expenses`,
      [businessId, period.from, period.to],
    );
    const revenue = BigInt(totals[0]?.revenue ?? "0");
    const cogs = BigInt(totals[0]?.cogs ?? "0");
    const expenses = BigInt(totals[0]?.expenses ?? "0");
    const grossProfit = revenue - cogs;
    const netProfit = grossProfit - expenses;

    const rows: ProfitLossRow[] = [
      {
        key: "revenue",
        line: "Revenue",
        amount: revenue.toString(),
        detail: "Accrual: finalized invoices minus credit notes",
      },
      {
        key: "cost_of_goods",
        line: "Cost of goods sold",
        amount: cogs.toString(),
        detail: "From product costs on finalized invoices",
      },
      {
        key: "gross_profit",
        line: "Gross profit",
        amount: grossProfit.toString(),
        detail: "Revenue minus cost of goods sold",
      },
      {
        key: "expenses",
        line: "Expenses",
        amount: expenses.toString(),
        detail: "Operating costs from the ledger",
      },
      {
        key: "net_profit",
        line: "Net profit",
        amount: netProfit.toString(),
        detail: "Gross profit minus expenses",
      },
    ];

    return {
      rows,
      notes: [
        "Accrual basis: revenue is counted on the invoice or credit note date, and an expense on the date it was spent, not when cash moved.",
        "Cost of goods sold includes only invoice lines whose product has a cost; a line without a product cost adds nothing.",
      ],
    };
  },
});
