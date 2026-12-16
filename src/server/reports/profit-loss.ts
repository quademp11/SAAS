/**
 * Profit and loss, accrual basis.
 *
 * Revenue is the credit balance movement on the business's revenue accounts and
 * expenses are the debit balance movement on its expense accounts, both read
 * from the journal for the report period. A customer payment or a transfer
 * therefore never counts as revenue or an expense.
 */

import { defineReport } from "./definition";

export type ProfitLossRow = {
  key: string;
  line: string;
  amount: string | null;
  detail: string;
};

type JournalTotalRow = { revenue: string; expenses: string };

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
                    where l.business_id = $1 and a.type = 'expense'
                      and e.entry_date >= $2::date and e.entry_date <= $3::date), 0)::text as expenses`,
      [businessId, period.from, period.to],
    );
    const revenue = BigInt(totals[0]?.revenue ?? "0");
    const expenses = BigInt(totals[0]?.expenses ?? "0");
    const netProfit = revenue - expenses;

    const rows: ProfitLossRow[] = [
      {
        key: "revenue",
        line: "Revenue",
        amount: revenue.toString(),
        detail: "Accrual: finalized invoices minus credit notes",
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
        detail: "Revenue minus expenses",
      },
    ];

    return {
      rows,
      notes: [
        "Accrual basis: revenue is counted on the invoice or credit note date, and an expense on the date it was spent, not when cash moved.",
      ],
    };
  },
});
