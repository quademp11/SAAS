/**
 * Tax summary for the period.
 *
 * Output tax is the tax collected on invoices less credit notes. Recoverable
 * input tax is the purchase tax reclaimed from tax payable through posted
 * expenses. Both move the business's tax account, and any other journal entry
 * on that account is shown so the net movement equals the tax account in the
 * journal. Non-recoverable purchase tax never reaches the tax account: it stays
 * in the expense, and is shown here as an expense.
 */

import { defineReport } from "./definition";

export type TaxSummaryRow = {
  key: string;
  line: string;
  amount: string;
  treatment: string;
  detail: string;
};

type TaxAccountRow = {
  output_tax: string;
  input_tax: string;
  other_movements: string;
  net_movement: string;
};

type BalanceRow = { balance: string };
type NonRecoverableRow = { tax: string };

export const taxSummaryReport = defineReport<TaxSummaryRow>({
  id: "tax_summary",
  title: "Tax summary",
  description: "Output tax collected, recoverable input tax, and non-recoverable tax as an expense.",
  permission: "ledger.read",
  filters: [],
  columns: [
    { key: "line", label: "Line", kind: "text", width: 180 },
    { key: "amount", label: "Amount", kind: "money" },
    { key: "treatment", label: "Treatment", kind: "text", width: 76 },
    { key: "detail", label: "Detail", kind: "text", width: 200 },
  ],
  totals: [],
  run: async ({ tx, businessId, period }) => {
    const movements = await tx.query<TaxAccountRow>(
      `select
         coalesce(sum(case when e.source_type in ('invoice', 'credit_note')
                           then l.credit_minor - l.debit_minor else 0 end), 0)::text as output_tax,
         coalesce(sum(case when e.source_type in ('expense', 'expense_reversal')
                           then l.debit_minor - l.credit_minor else 0 end), 0)::text as input_tax,
         coalesce(sum(case when e.source_type in ('invoice', 'credit_note', 'expense', 'expense_reversal')
                           then 0 else l.credit_minor - l.debit_minor end), 0)::text as other_movements,
         coalesce(sum(l.credit_minor - l.debit_minor), 0)::text as net_movement
         from journal_lines l
         join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
         join accounts a on a.business_id = l.business_id and a.id = l.account_id
        where l.business_id = $1
          and a.id = (select tax_account_id from businesses where id = $1)
          and e.entry_date >= $2::date and e.entry_date <= $3::date`,
      [businessId, period.from, period.to],
    );
    const outputTax = BigInt(movements[0]?.output_tax ?? "0");
    const inputTax = BigInt(movements[0]?.input_tax ?? "0");
    const other = BigInt(movements[0]?.other_movements ?? "0");
    const netMovement = BigInt(movements[0]?.net_movement ?? "0");

    const balanceRows = await tx.query<BalanceRow>(
      `select coalesce(sum(l.credit_minor - l.debit_minor), 0)::text as balance
         from journal_lines l
         join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
         join accounts a on a.business_id = l.business_id and a.id = l.account_id
        where l.business_id = $1
          and a.id = (select tax_account_id from businesses where id = $1)
          and e.entry_date <= $2::date`,
      [businessId, period.to],
    );
    const closingBalance = BigInt(balanceRows[0]?.balance ?? "0");

    const nonRecoverableRows = await tx.query<NonRecoverableRow>(
      `select coalesce(sum(case when reverses_expense_id is null then 1 else -1 end * tax_minor), 0)::text as tax
         from expenses
        where business_id = $1 and status = 'posted' and not tax_recoverable
          and spent_on >= $2::date and spent_on <= $3::date`,
      [businessId, period.from, period.to],
    );
    const nonRecoverable = BigInt(nonRecoverableRows[0]?.tax ?? "0");

    const rows: TaxSummaryRow[] = [
      {
        key: "output_tax",
        line: "Output tax collected",
        amount: outputTax.toString(),
        treatment: "Tax payable",
        detail: "Tax charged on invoices less credit notes in the period",
      },
      {
        key: "input_tax",
        line: "Recoverable input tax",
        amount: inputTax.toString(),
        treatment: "Tax payable",
        detail: "Purchase tax reclaimed on posted expenses in the period",
      },
      {
        key: "other_movements",
        line: "Other tax account movements",
        amount: other.toString(),
        treatment: "Tax payable",
        detail: "Journal entries outside invoices, credit notes and expenses",
      },
      {
        key: "net_tax",
        line: "Net tax payable for the period",
        amount: netMovement.toString(),
        treatment: "Net",
        detail: "Output tax minus recoverable input tax, plus other movements",
      },
      {
        key: "tax_balance",
        line: "Tax account balance at period end",
        amount: closingBalance.toString(),
        treatment: "Balance",
        detail: `Credit balance in tax payable as of ${period.to}`,
      },
      {
        key: "non_recoverable_tax",
        line: "Non-recoverable tax (an expense)",
        amount: nonRecoverable.toString(),
        treatment: "Expense",
        detail: "Purchase tax that cannot be reclaimed; already inside expense categories",
      },
    ];

    return {
      rows,
      notes: [
        "Output tax is charged on sales and reduces tax payable. Recoverable purchase tax is reclaimed and also reduces tax payable.",
        "Non-recoverable purchase tax is not reclaimed; it stays an expense and does not move the tax account.",
      ],
    };
  },
});
