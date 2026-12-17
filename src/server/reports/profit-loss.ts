/**
 * Profit and loss, accrual basis.
 *
 * Revenue, cost of goods sold and expenses are read from the journal for the
 * report period, so a customer payment or a transfer never counts as revenue or
 * an expense. Cost of goods comes from the product cost snapshotted on each
 * finalized invoice line (and reversed on a credit note line); only lines whose
 * product has a cost contribute.
 *
 * Expenses are shown by expense category from the posted expense documents
 * (non-recoverable tax stays in the expense). Any other posting to an expense
 * account, such as a bad-debt write-off or a manual journal entry, is shown by
 * account name so the total always equals the expense accounts in the journal.
 */

import { defineReport } from "./definition";

export type ProfitLossRow = {
  key: string;
  line: string;
  amount: string | null;
  detail: string;
};

type JournalTotalRow = { revenue: string; cogs: string; expenses: string };

type JournalExpenseAccountRow = { id: string; code: string; name: string; amount: string };

type CategoryExpenseRow = { category_id: string; category_name: string; account_id: string; amount: string };

/** Gross or net margin as a percentage; never called when revenue is zero. */
function formatMargin(part: bigint, whole: bigint): string {
  const negative = part < 0n;
  const absolute = negative ? -part : part;
  const tenths = (absolute * 1000n + whole / 2n) / whole;
  const wholePercent = tenths / 10n;
  const fraction = tenths % 10n;
  return `${negative ? "-" : ""}${wholePercent}.${fraction}%`;
}

export const profitLossReport = defineReport<ProfitLossRow>({
  id: "profit_loss",
  title: "Profit and loss",
  description: "Accrual-basis revenue, cost of goods and expenses for the period.",
  permission: "ledger.read",
  filters: [],
  columns: [
    { key: "line", label: "Line", kind: "text", width: 180 },
    { key: "amount", label: "Amount", kind: "money" },
    { key: "detail", label: "Detail", kind: "text", width: 260 },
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
    const expensesTotal = BigInt(totals[0]?.expenses ?? "0");
    const grossProfit = revenue - cogs;

    const accountTotals = await tx.query<JournalExpenseAccountRow>(
      `select a.id, a.code, a.name,
              sum(l.debit_minor - l.credit_minor)::text as amount
         from journal_lines l
         join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
         join accounts a on a.business_id = l.business_id and a.id = l.account_id
        where l.business_id = $1 and a.type = 'expense' and a.code <> '5000'
          and e.entry_date >= $2::date and e.entry_date <= $3::date
        group by a.id, a.code, a.name
       having sum(l.debit_minor - l.credit_minor) <> 0
        order by a.code asc`,
      [businessId, period.from, period.to],
    );

    const categoryRows = await tx.query<CategoryExpenseRow>(
      `select c.id as category_id, c.name as category_name, c.account_id,
              sum(case when e.reverses_expense_id is null then 1 else -1 end
                  * (e.net_minor + case when e.tax_recoverable then 0 else e.tax_minor end))::text as amount
         from expenses e
         join expense_categories c on c.business_id = e.business_id and c.id = e.category_id
        where e.business_id = $1 and e.status = 'posted'
          and e.spent_on >= $2::date and e.spent_on <= $3::date
        group by c.id, c.name, c.account_id
        order by c.name asc`,
      [businessId, period.from, period.to],
    );

    const byAccount = new Map<string, bigint>();
    const expenseRows: ProfitLossRow[] = [];
    for (const row of categoryRows) {
      const amount = BigInt(row.amount);
      if (amount === 0n) continue;
      byAccount.set(row.account_id, (byAccount.get(row.account_id) ?? 0n) + amount);
      expenseRows.push({
        key: `category:${row.category_id}`,
        line: row.category_name,
        amount: amount.toString(),
        detail: "Expense category",
      });
    }

    for (const account of accountTotals) {
      const journalAmount = BigInt(account.amount);
      const explained = byAccount.get(account.id) ?? 0n;
      const remaining = journalAmount - explained;
      if (remaining !== 0n) {
        expenseRows.push({
          key: `account:${account.id}`,
          line: account.name,
          amount: remaining.toString(),
          detail: `Account ${account.code}${explained !== 0n ? " (ledger postings outside expense categories)" : ""}`,
        });
      }
    }

    const expenseSum = expenseRows.reduce((sum, row) => sum + BigInt(row.amount ?? "0"), 0n);
    const netProfit = grossProfit - expenseSum;

    const lineCounts = await tx.query<{ total_lines: number; missing_items: number }>(
      `select count(*)::int as total_lines,
              coalesce(sum(case when l.cost_known then 0 else 1 end), 0)::int as missing_items
         from invoice_lines l
         join invoices i on i.business_id = l.business_id and i.id = l.invoice_id
        where l.business_id = $1 and i.finalized_at is not null
          and i.issue_date >= $2::date and i.issue_date <= $3::date`,
      [businessId, period.from, period.to],
    );
    const totalLines = Number(lineCounts[0]?.total_lines ?? 0);
    const missingItems = Number(lineCounts[0]?.missing_items ?? 0);
    const missingLabel = `cost of goods missing for ${missingItems} ${missingItems === 1 ? "item" : "items"}`;

    let grossDetail: string;
    let netDetail: string;
    if (missingItems > 0) {
      grossDetail = `Margin not reliable: ${missingLabel}`;
      netDetail = `Margin not reliable: ${missingLabel}`;
    } else if (revenue <= 0n) {
      grossDetail = "No revenue in this period";
      netDetail = "No revenue in this period";
    } else {
      grossDetail = `Gross margin ${formatMargin(grossProfit, revenue)}, revenue minus cost of goods sold`;
      netDetail = `Net margin ${formatMargin(netProfit, revenue)}, gross profit minus total expenses`;
    }

    const notes = [
      "Accrual basis: revenue is counted on the invoice or credit note date, and an expense on the date it was spent, not when cash moved.",
    ];
    if (missingItems > 0) {
      notes.push(
        `${missingLabel[0]!.toUpperCase()}${missingLabel.slice(1)}. Gross profit and net profit treat their cost as zero, so the margin is overstated by an unknown amount and is not shown as a percentage.`,
      );
    } else if (totalLines > 0) {
      notes.push("Every finalized invoice line in the period has a product cost, so the margins are complete.");
    } else {
      notes.push("No finalized invoice lines in this period, so there is no cost of goods to check.");
    }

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
        detail: missingItems > 0 ? missingLabel : "From product costs on finalized invoices",
      },
      {
        key: "gross_profit",
        line: "Gross profit",
        amount: grossProfit.toString(),
        detail: grossDetail,
      },
      ...expenseRows,
      {
        key: "expenses",
        line: "Total expenses",
        amount: expenseSum.toString(),
        detail: `All expenses except cost of goods sold${expenseSum !== expensesTotal ? " (does not match the ledger)" : ""}`,
      },
      {
        key: "net_profit",
        line: "Net profit",
        amount: netProfit.toString(),
        detail: netDetail,
      },
    ];

    return { rows, notes };
  },
});
