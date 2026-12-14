/**
 * Facts about expenses and money accounts that must agree, checked after every
 * expense, transfer and opening balance. `reconcileAccounting` collects the
 * problems; `assertAccounting` throws so a test or a health check fails the
 * build rather than printing a warning nobody reads.
 *
 * 1. The trial balance sums to zero.
 * 2. Every expense posting equals the expense documents it came from, grouped
 *    by the category's expense account.
 * 3. Recoverable purchase tax on the tax account equals the recoverable tax on
 *    posted expenses (reversals included).
 * 4. Every transfer and opening balance has one balanced entry that touches
 *    exactly the accounts its document names.
 */

import { withTenant, type Db } from "./db";
import type { PermissionContext } from "./rbac";

export type AccountingReport = {
  trialBalanceMinor: string;
  moneyAccountBalances: { code: string; name: string; balanceMinor: string }[];
  expensePostingMinor: string;
  recoverableTaxMinor: string;
  problems: string[];
};

/** Sum of every journal line by account, for the accounts named. */
async function balances(
  tx: Parameters<Parameters<Db["transaction"]>[0]>[0],
  businessId: string,
  codes: string[],
): Promise<Map<string, bigint>> {
  const rows = await tx.query<{ code: string; balance: string }>(
    `select a.code, coalesce(sum(l.debit_minor - l.credit_minor), 0)::text as balance
       from accounts a
       left join journal_lines l on l.business_id = a.business_id and l.account_id = a.id
      where a.business_id = $1 and a.code = any($2::text[])
      group by a.code`,
    [businessId, codes],
  );
  return new Map(rows.map((row) => [row.code, BigInt(row.balance)]));
}

export async function reconcileAccounting(db: Db, context: PermissionContext): Promise<AccountingReport> {
  return withTenant(db, context, async (tx) => {
    const trialRows = await tx.query<{ debit: string; credit: string }>(
      `select coalesce(sum(debit_minor), 0)::text as debit, coalesce(sum(credit_minor), 0)::text as credit
         from journal_lines where business_id = $1`,
      [context.businessId],
    );
    const trialBalanceMinor = BigInt(trialRows[0]?.debit ?? "0") - BigInt(trialRows[0]?.credit ?? "0");

    const money = await balances(tx, context.businessId, ["1000", "1010", "1020"]);
    const names = await tx.query<{ code: string; name: string }>(
      `select code, name from accounts where business_id = $1 and code = any($2::text[]) order by code`,
      [context.businessId, ["1000", "1010", "1020"]],
    );

    // What the expense documents say each expense account should hold.
    const expectedRows = await tx.query<{ account_id: string; expected: string }>(
      `select c.account_id,
              sum((case when e.reverses_expense_id is null then 1 else -1 end) *
                  (e.net_minor + case when e.tax_recoverable then 0 else e.tax_minor end))::text as expected
         from expenses e
         join expense_categories c on c.business_id = e.business_id and c.id = e.category_id
        where e.business_id = $1 and e.status = 'posted'
        group by c.account_id`,
      [context.businessId],
    );
    const expectedByAccount = new Map(expectedRows.map((row) => [row.account_id, BigInt(row.expected)]));

    const postedRows = await tx.query<{ account_id: string; posted: string }>(
      `select l.account_id, sum(l.debit_minor - l.credit_minor)::text as posted
         from journal_lines l
         join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
         join accounts a on a.business_id = l.business_id and a.id = l.account_id
        where l.business_id = $1 and e.source_type in ('expense', 'expense_reversal')
          and a.type = 'expense'
        group by l.account_id`,
      [context.businessId],
    );
    const postedByAccount = new Map(postedRows.map((row) => [row.account_id, BigInt(row.posted)]));

    const problems: string[] = [];
    if (trialBalanceMinor !== 0n) {
      problems.push(`Trial balance is ${trialBalanceMinor} minor units, not zero`);
    }

    const accountIds = new Set([...expectedByAccount.keys(), ...postedByAccount.keys()]);
    for (const accountId of accountIds) {
      const expected = expectedByAccount.get(accountId) ?? 0n;
      const posted = postedByAccount.get(accountId) ?? 0n;
      if (expected !== posted) {
        problems.push(`Expense account ${accountId} holds ${posted} but its documents say ${expected}`);
      }
    }

    // Tax account lines that came from expenses, against recoverable tax held.
    const taxRows = await tx.query<{ posted: string; expected: string }>(
      `select
         coalesce((select sum(l.debit_minor - l.credit_minor)
                     from journal_lines l
                     join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
                     join businesses b on b.id = l.business_id
                    where l.business_id = $1 and l.account_id = b.tax_account_id
                      and e.source_type in ('expense', 'expense_reversal')), 0)::text as posted,
         coalesce((select sum((case when e.reverses_expense_id is null then 1 else -1 end) * e.tax_minor)
                     from expenses e
                    where e.business_id = $1 and e.status = 'posted' and e.tax_recoverable), 0)::text as expected`,
      [context.businessId],
    );
    const recoverableTax = BigInt(taxRows[0]?.posted ?? "0");
    const expectedTax = BigInt(taxRows[0]?.expected ?? "0");
    if (recoverableTax !== expectedTax) {
      problems.push(`Recoverable purchase tax ${recoverableTax} does not equal the expenses' tax ${expectedTax}`);
    }

    // A transfer must touch exactly its two accounts, with one equal debit and credit.
    const transferRows = await tx.query<{ broken: string }>(
      `select count(*)::text as broken from (
         select t.id
           from account_transfers t
           join journal_entries e on e.business_id = t.business_id and e.id = t.journal_entry_id
           join journal_lines l on l.business_id = e.business_id and l.entry_id = e.id
          where t.business_id = $1
          group by t.id, t.from_account_id, t.to_account_id, t.amount_minor
         having count(*) <> 2
             or sum(l.debit_minor) <> t.amount_minor
             or sum(l.credit_minor) <> t.amount_minor
             or not bool_or(l.account_id = t.from_account_id and l.credit_minor = t.amount_minor)
             or not bool_or(l.account_id = t.to_account_id and l.debit_minor = t.amount_minor)
       ) broken`,
      [context.businessId],
    );
    if (Number(transferRows[0]?.broken ?? 0) > 0) {
      problems.push(`${transferRows[0]!.broken} transfer(s) do not post to their two accounts`);
    }

    const openingRows = await tx.query<{ broken: string }>(
      `select count(*)::text as broken from (
         select o.id
           from account_opening_balances o
           join journal_entries e on e.business_id = o.business_id and e.id = o.journal_entry_id
           join journal_lines l on l.business_id = e.business_id and l.entry_id = e.id
          where o.business_id = $1
          group by o.id, o.account_id, o.amount_minor
         having sum(l.debit_minor) <> o.amount_minor
             or sum(l.credit_minor) <> o.amount_minor
             or not bool_or(l.account_id = o.account_id and l.debit_minor = o.amount_minor)
       ) broken`,
      [context.businessId],
    );
    if (Number(openingRows[0]?.broken ?? 0) > 0) {
      problems.push(`${openingRows[0]!.broken} opening balance(s) do not post as one balanced entry`);
    }

    const expensePostingMinor = [...postedByAccount.values()].reduce((sum, value) => sum + value, 0n);
    return {
      trialBalanceMinor: trialBalanceMinor.toString(),
      moneyAccountBalances: names.map((row) => ({
        code: row.code,
        name: row.name,
        balanceMinor: (money.get(row.code) ?? 0n).toString(),
      })),
      expensePostingMinor: expensePostingMinor.toString(),
      recoverableTaxMinor: recoverableTax.toString(),
      problems,
    };
  });
}

export async function assertAccounting(db: Db, context: PermissionContext): Promise<AccountingReport> {
  const report = await reconcileAccounting(db, context);
  if (report.problems.length > 0) {
    throw new Error(`Expenses and accounts do not reconcile: ${report.problems.join("; ")}`);
  }
  return report;
}
