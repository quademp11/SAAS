/**
 * Pure double-entry rules. The database enforces balance and append-only at
 * commit; this module is the same rule set the service checks first, so a bad
 * entry is rejected before it reaches Postgres.
 */

export type LedgerLine = {
  accountId: string;
  debitMinor: bigint;
  creditMinor: bigint;
};

export class UnbalancedEntryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnbalancedEntryError";
  }
}

export function totals(lines: LedgerLine[]): { debit: bigint; credit: bigint } {
  let debit = 0n;
  let credit = 0n;
  for (const line of lines) {
    debit += line.debitMinor;
    credit += line.creditMinor;
  }
  return { debit, credit };
}

export function assertBalanced(lines: LedgerLine[]): void {
  if (lines.length < 2) {
    throw new UnbalancedEntryError("A journal entry needs at least two lines");
  }
  for (const line of lines) {
    if (line.debitMinor < 0n || line.creditMinor < 0n) {
      throw new UnbalancedEntryError("Journal amounts cannot be negative");
    }
    if ((line.debitMinor === 0n) === (line.creditMinor === 0n)) {
      throw new UnbalancedEntryError("Each line must be a debit or a credit, not both or neither");
    }
  }
  const { debit, credit } = totals(lines);
  if (debit !== credit) {
    throw new UnbalancedEntryError(`Entry is unbalanced: debit ${debit}, credit ${credit}`);
  }
}

export type TrialBalanceRow = {
  accountId: string;
  code: string;
  name: string;
  type: string;
  debitMinor: bigint;
  creditMinor: bigint;
  balanceMinor: bigint;
};

/** Debit-positive balance per account, with a zero-sum check. */
export function trialBalance(
  accounts: { id: string; code: string; name: string; type: string }[],
  lines: { accountId: string; debitMinor: bigint; creditMinor: bigint }[],
): TrialBalanceRow[] {
  const rows: TrialBalanceRow[] = accounts.map((account) => ({
    accountId: account.id,
    code: account.code,
    name: account.name,
    type: account.type,
    debitMinor: 0n,
    creditMinor: 0n,
    balanceMinor: 0n,
  }));
  const byId = new Map(rows.map((row) => [row.accountId, row]));

  for (const line of lines) {
    const row = byId.get(line.accountId);
    if (!row) continue;
    row.debitMinor += line.debitMinor;
    row.creditMinor += line.creditMinor;
  }
  for (const row of rows) row.balanceMinor = row.debitMinor - row.creditMinor;
  return rows;
}

export function trialBalanceSum(rows: TrialBalanceRow[]): bigint {
  return rows.reduce((sum, row) => sum + row.balanceMinor, 0n);
}
