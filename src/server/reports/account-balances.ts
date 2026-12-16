/**
 * Account balances overview.
 *
 * Every account balance is read from the journal up to the report period's end
 * date, never stored. Debit-normal accounts (assets and expenses) show a
 * positive debit balance; credit-normal accounts (liabilities, equity and
 * revenue) show a positive credit balance. Movement covers only the period.
 */

import { defineReport } from "./definition";

export type AccountBalancesRow = {
  key: string;
  code: string;
  account: string;
  type: string;
  movement: string;
  balance: string;
};

type AccountAggregateRow = {
  id: string;
  code: string;
  name: string;
  account_type: "asset" | "liability" | "equity" | "revenue" | "expense";
  movement_signed: string;
  closing_signed: string;
};

const TYPE_LABELS: Record<AccountAggregateRow["account_type"], string> = {
  asset: "Asset",
  liability: "Liability",
  equity: "Equity",
  revenue: "Revenue",
  expense: "Expense",
};

function normalBalance(type: AccountAggregateRow["account_type"], signed: bigint): bigint {
  return type === "asset" || type === "expense" ? signed : -signed;
}

export const accountBalancesReport = defineReport<AccountBalancesRow>({
  id: "account_balances",
  title: "Account balances",
  description: "Every account's movement in the period and balance as of the period end, from the journal.",
  permission: "ledger.read",
  filters: [
    {
      key: "side",
      label: "Accounts",
      type: "select",
      options: [
        { value: "all", label: "All accounts" },
        { value: "balance_sheet", label: "Balance sheet only" },
        { value: "profit_loss", label: "Revenue and expenses only" },
      ],
      defaultValue: "all",
    },
  ],
  columns: [
    { key: "code", label: "Code", kind: "text", width: 46 },
    { key: "account", label: "Account", kind: "text", width: 160 },
    { key: "type", label: "Type", kind: "text", width: 64 },
    { key: "movement", label: "Movement", kind: "money" },
    { key: "balance", label: "Balance at end", kind: "money" },
  ],
  totals: [],
  run: async ({ tx, businessId, period, filters }) => {
    const aggregateRows = await tx.query<AccountAggregateRow>(
      `select a.id::text as id, a.code, a.name, a.type as account_type,
              coalesce(sum(case when e.entry_date >= $2::date and e.entry_date <= $3::date
                                then l.debit_minor - l.credit_minor else 0 end), 0)::text as movement_signed,
              coalesce(sum(case when e.entry_date <= $3::date
                                then l.debit_minor - l.credit_minor else 0 end), 0)::text as closing_signed
         from accounts a
         left join journal_lines l on l.business_id = a.business_id and l.account_id = a.id
         left join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
        where a.business_id = $1
        group by a.id, a.code, a.name, a.type
       order by a.code asc`,
      [businessId, period.from, period.to],
    );

    const rows: AccountBalancesRow[] = [];
    for (const row of aggregateRows) {
      const movement = normalBalance(row.account_type, BigInt(row.movement_signed));
      const balance = normalBalance(row.account_type, BigInt(row.closing_signed));
      if (movement === 0n && balance === 0n) continue;
      if (filters.side === "balance_sheet" && row.account_type !== "asset" && row.account_type !== "liability" && row.account_type !== "equity") continue;
      if (filters.side === "profit_loss" && row.account_type !== "revenue" && row.account_type !== "expense") continue;
      rows.push({
        key: row.id,
        code: row.code,
        account: row.name,
        type: TYPE_LABELS[row.account_type],
        movement: movement.toString(),
        balance: balance.toString(),
      });
    }

    return {
      rows,
      notes: [
        `Balances are normal-side positive as of ${period.to}: debit for assets and expenses, credit for liabilities, equity and revenue.`,
        `Movement covers ${period.from} to ${period.to}.`,
      ],
    };
  },
});
