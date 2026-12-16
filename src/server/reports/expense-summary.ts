/**
 * Expense summary by category.
 *
 * Only posted expenses count; a pending or rejected expense is not in the
 * ledger yet. A reversal row subtracts from its category on its own date. The
 * filter can narrow the rows to recoverable or non-recoverable tax, which also
 * narrows the totals to the rows shown.
 */

import { defineReport } from "./definition";

export type ExpenseSummaryRow = {
  key: string;
  category: string;
  expenses: number;
  net: string;
  tax: string;
  total: string;
};

type AggregateRow = {
  category_id: string;
  category_name: string;
  expenses: number;
  net: string;
  tax: string;
  total: string;
};

export const expenseSummaryReport = defineReport<ExpenseSummaryRow>({
  id: "expense_summary",
  title: "Expense summary",
  description: "Posted expenses grouped by category, with the tax inside them.",
  permission: "ledger.read",
  filters: [
    {
      key: "tax",
      label: "Tax treatment",
      type: "select",
      options: [
        { value: "all", label: "All expenses" },
        { value: "recoverable", label: "Recoverable tax only" },
        { value: "non_recoverable", label: "Non-recoverable tax only" },
      ],
      defaultValue: "all",
    },
  ],
  columns: [
    { key: "category", label: "Category", kind: "text", width: 170 },
    { key: "expenses", label: "Expenses", kind: "number" },
    { key: "net", label: "Net", kind: "money" },
    { key: "tax", label: "Tax", kind: "money" },
    { key: "total", label: "Total paid", kind: "money" },
  ],
  totals: ["expenses", "net", "tax", "total"],
  run: async ({ tx, businessId, period, filters }) => {
    const rows = await tx.query<AggregateRow>(
      `select c.id::text as category_id,
              c.name as category_name,
              coalesce(sum(case when e.reverses_expense_id is null then 1 else -1 end), 0)::int as expenses,
              coalesce(sum(case when e.reverses_expense_id is null then 1 else -1 end * e.net_minor), 0)::text as net,
              coalesce(sum(case when e.reverses_expense_id is null then 1 else -1 end * e.tax_minor), 0)::text as tax,
              coalesce(sum(case when e.reverses_expense_id is null then 1 else -1 end * e.amount_minor), 0)::text as total
         from expenses e
         join expense_categories c on c.business_id = e.business_id and c.id = e.category_id
        where e.business_id = $1
          and e.status = 'posted'
          and e.spent_on >= $2::date
          and e.spent_on <= $3::date
          and ($4::text = 'all'
               or ($4::text = 'recoverable' and e.tax_recoverable)
               or ($4::text = 'non_recoverable' and not e.tax_recoverable))
        group by c.id, c.name
       order by c.name asc`,
      [businessId, period.from, period.to, filters.tax],
    );

    const mapped: ExpenseSummaryRow[] = [];
    for (const row of rows) {
      const total = BigInt(row.total);
      const expenses = Number(row.expenses);
      if (total === 0n && expenses === 0) continue;
      mapped.push({
        key: row.category_id,
        category: row.category_name,
        expenses,
        net: String(row.net),
        tax: String(row.tax),
        total: String(row.total),
      });
    }

    return {
      rows: mapped,
      notes: [
        "Posted expenses only, on the date the money was spent. Pending and rejected expenses are left out; reversals subtract from their category.",
        "Recoverable tax is reclaimed from tax payable; non-recoverable tax cannot be reclaimed, so the full total paid is the expense.",
      ],
    };
  },
});
