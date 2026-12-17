/**
 * Money accounts: cash, bank and wallet.
 *
 * A money account is an ordinary asset account. Its balance is never stored: it
 * is the sum of its journal lines, so the balance on screen and the ledger can
 * never disagree. An opening balance and a transfer each post one balanced
 * entry in the same transaction as their document.
 */

import { formatMoney } from "@/domain/money";
import { recordAudit } from "./audit";
import { withTenant, type Db, type Tx } from "./db";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { assertDate, businessSettings, localToday } from "./invoices";
import { postEntryInTx } from "./ledger";
import type { PermissionContext } from "./rbac";

const MONEY_CODES = ["1000", "1010", "1020"];

export type MoneyAccount = {
  id: string;
  code: string;
  name: string;
  balanceMinor: string;
  balanceLabel: string;
  hasOpeningBalance: boolean;
};

function isoDate(value: string | Date | null): string {
  if (value === null) return "";
  if (typeof value === "string") return value.slice(0, 10);
  const useUtc = value.getUTCHours() === 0 && value.getUTCMinutes() === 0 && value.getUTCSeconds() === 0 && value.getUTCMilliseconds() === 0;
  const year = useUtc ? value.getUTCFullYear() : value.getFullYear();
  const month = String((useUtc ? value.getUTCMonth() : value.getMonth()) + 1).padStart(2, "0");
  const day = String(useUtc ? value.getUTCDate() : value.getDate()).padStart(2, "0");
  return `${String(year).padStart(4, "0")}-${month}-${day}`;
}

async function readAccount(tx: Tx, businessId: string, accountId: string) {
  const rows = await tx.query<{ id: string; code: string; name: string; type: string }>(
    `select id, code, name, type from accounts where business_id = $1 and id = $2`,
    [businessId, accountId],
  );
  const account = rows[0];
  if (!account) throw new NotFoundError("Account not found");
  return account;
}

/** The money account's code must be one of the three the app treats as money. */
function assertMoneyAccount(account: { code: string; type: string }): void {
  if (account.type !== "asset" || !MONEY_CODES.includes(account.code)) {
    throw new ValidationError("Choose a cash, bank or wallet account");
  }
}

export async function listMoneyAccounts(db: Db, context: PermissionContext): Promise<MoneyAccount[]> {
  return withTenant(db, context, async (tx) => {
    const business = await businessSettings(tx, context.businessId);
    const rows = await tx.query<{
      id: string;
      code: string;
      name: string;
      balance: string;
      opening: boolean;
    }>(
      `select a.id, a.code, a.name,
              coalesce((select sum(l.debit_minor - l.credit_minor)
                          from journal_lines l
                         where l.business_id = a.business_id and l.account_id = a.id), 0)::text as balance,
              exists (select 1 from account_opening_balances o
                       where o.business_id = a.business_id and o.account_id = a.id) as opening
         from accounts a
        where a.business_id = $1 and a.code = any($2::text[])
        order by a.code asc`,
      [context.businessId, MONEY_CODES],
    );
    return rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      balanceMinor: row.balance,
      balanceLabel: formatMoney(BigInt(row.balance), business.currency),
      hasOpeningBalance: row.opening,
    }));
  });
}

export type AccountStatement = {
  account: { id: string; code: string; name: string };
  currency: string;
  openingMinor: string;
  closingMinor: string;
  closingLabel: string;
  lines: {
    id: string;
    date: string;
    entryNo: string;
    memo: string;
    sourceType: string;
    debitMinor: string;
    creditMinor: string;
    balanceMinor: string;
  }[];
};

export async function accountStatement(
  db: Db,
  context: PermissionContext,
  accountId: string,
): Promise<AccountStatement> {
  return withTenant(db, context, async (tx) => {
    const account = await readAccount(tx, context.businessId, accountId);
    assertMoneyAccount(account);
    const business = await businessSettings(tx, context.businessId);
    const rows = await tx.query<{
      id: string;
      date: string | Date;
      entry_no: string;
      memo: string;
      source_type: string;
      debit_minor: string;
      credit_minor: string;
    }>(
      `select e.id, e.entry_date as date, e.entry_no::text, e.memo, e.source_type,
              l.debit_minor::text, l.credit_minor::text
         from journal_lines l
         join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
        where l.business_id = $1 and l.account_id = $2
        order by e.entry_date asc, e.entry_no asc, l.id asc`,
      [context.businessId, accountId],
    );

    let running = 0n;
    const lines = rows.map((row) => {
      running += BigInt(row.debit_minor) - BigInt(row.credit_minor);
      return {
        id: row.id,
        date: isoDate(row.date),
        entryNo: row.entry_no,
        memo: row.memo,
        sourceType: row.source_type,
        debitMinor: row.debit_minor,
        creditMinor: row.credit_minor,
        balanceMinor: running.toString(),
      };
    });

    return {
      account: { id: account.id, code: account.code, name: account.name },
      currency: business.currency,
      openingMinor: "0",
      closingMinor: running.toString(),
      closingLabel: formatMoney(running, business.currency),
      lines,
    };
  });
}

export async function recordAccountOpeningBalance(
  db: Db,
  context: PermissionContext,
  accountId: string,
  input: { amountMinor: bigint; asOfDate?: string; idempotencyKey?: string },
): Promise<AccountStatement> {
  if (input.amountMinor <= 0n) throw new ValidationError("An opening balance must be more than zero");
  return withTenant(db, context, async (tx) => {
    const account = await readAccount(tx, context.businessId, accountId);
    assertMoneyAccount(account);
    const business = await businessSettings(tx, context.businessId);
    const asOfDate = input.asOfDate ?? localToday(business.timezone);
    assertDate(asOfDate, "Opening balance date");

    const existing = await tx.query<{ id: string }>(
      `select id from account_opening_balances where business_id = $1 and account_id = $2`,
      [context.businessId, accountId],
    );
    if (existing[0]) throw new ConflictError("That account already has an opening balance");

    const key = input.idempotencyKey?.trim() || null;
    if (key) {
      const replay = await tx.query<{ id: string }>(
        `select id from account_opening_balances where business_id = $1 and idempotency_key = $2`,
        [context.businessId, key],
      );
      if (replay[0]) return statementInTx(tx, context, accountId);
    }

    const inserted = await tx.query<{ id: string }>(
      `insert into account_opening_balances
         (business_id, account_id, as_of_date, amount_minor, journal_entry_id, idempotency_key, created_by_user_id)
       values ($1, $2, $3, $4, null, $5, $6)
       returning id`,
      [context.businessId, accountId, asOfDate, input.amountMinor.toString(), key, context.userId],
    );
    const openingId = inserted[0]?.id;
    if (!openingId) throw new Error("Could not record the opening balance");

    const equity = await tx.query<{ id: string }>(
      `select id from accounts where business_id = $1 and code = '3000'`,
      [context.businessId],
    );
    if (!equity[0]) throw new ValidationError("The opening balance equity account is missing");

    const entry = await postEntryInTx(tx, context, {
      entryDate: asOfDate,
      memo: `Opening balance: ${account.name}`,
      lines: [
        { accountId, debitMinor: input.amountMinor, creditMinor: 0n },
        { accountId: equity[0].id, debitMinor: 0n, creditMinor: input.amountMinor },
      ],
      sourceType: "account_opening_balance",
      sourceId: openingId,
      idempotencyKey: `account-opening:${openingId}`,
    });
    await tx.query(
      `update account_opening_balances set journal_entry_id = $3 where business_id = $1 and id = $2`,
      [context.businessId, openingId, entry.id],
    );

    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "account.opening_balance",
      entity: "account_opening_balance",
      entityId: openingId,
      after: { accountId, asOfDate, amountMinor: input.amountMinor.toString(), journalEntryId: entry.id },
    });

    return statementInTx(tx, context, accountId);
  });
}

export type TransferInput = {
  fromAccountId: string;
  toAccountId: string;
  amountMinor: bigint;
  transferredOn?: string;
  reference?: string;
  idempotencyKey?: string;
};

export type AccountTransfer = {
  id: string;
  fromAccountId: string;
  toAccountId: string;
  amountMinor: string;
  transferredOn: string;
  reference: string;
  journalEntryId: string;
};

export async function createTransfer(
  db: Db,
  context: PermissionContext,
  input: TransferInput,
): Promise<AccountTransfer> {
  if (input.amountMinor <= 0n) throw new ValidationError("A transfer must be more than zero");
  if (input.fromAccountId === input.toAccountId) {
    throw new ValidationError("Choose two different accounts");
  }
  const key = input.idempotencyKey?.trim() || null;

  return withTenant(db, context, async (tx) => {
    if (key) {
      const replay = await tx.query<{ id: string }>(
        `select id from account_transfers where business_id = $1 and idempotency_key = $2`,
        [context.businessId, key],
      );
      if (replay[0]) return transferInTx(tx, context, replay[0].id);
    }

    const from = await readAccount(tx, context.businessId, input.fromAccountId);
    const to = await readAccount(tx, context.businessId, input.toAccountId);
    assertMoneyAccount(from);
    assertMoneyAccount(to);

    const business = await businessSettings(tx, context.businessId);
    const transferredOn = input.transferredOn ?? localToday(business.timezone);
    assertDate(transferredOn, "Transfer date");

    const inserted = await tx.query<{ id: string }>(
      `insert into account_transfers
         (business_id, from_account_id, to_account_id, amount_minor, transferred_on, reference,
          journal_entry_id, idempotency_key, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, null, $7, $8)
       returning id`,
      [
        context.businessId,
        from.id,
        to.id,
        input.amountMinor.toString(),
        transferredOn,
        input.reference?.trim() ?? "",
        key,
        context.userId,
      ],
    );
    const transferId = inserted[0]?.id;
    if (!transferId) throw new Error("Could not record the transfer");

    const entry = await postEntryInTx(tx, context, {
      entryDate: transferredOn,
      memo: `Transfer ${from.name} to ${to.name}${input.reference?.trim() ? `: ${input.reference.trim()}` : ""}`,
      lines: [
        { accountId: to.id, debitMinor: input.amountMinor, creditMinor: 0n },
        { accountId: from.id, debitMinor: 0n, creditMinor: input.amountMinor },
      ],
      sourceType: "account_transfer",
      sourceId: transferId,
      idempotencyKey: `account-transfer:${transferId}`,
    });

    await tx.query(`update account_transfers set journal_entry_id = $3 where business_id = $1 and id = $2`, [
      context.businessId,
      transferId,
      entry.id,
    ]);

    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "account.transfer",
      entity: "account_transfer",
      entityId: transferId,
      after: { from: from.code, to: to.code, amountMinor: input.amountMinor.toString(), journalEntryId: entry.id },
    });

    return transferInTx(tx, context, transferId);
  });
}

async function transferInTx(tx: Tx, context: PermissionContext, transferId: string): Promise<AccountTransfer> {
  const rows = await tx.query<{
    id: string;
    from_account_id: string;
    to_account_id: string;
    amount_minor: string;
    transferred_on: string | Date;
    reference: string;
    journal_entry_id: string;
  }>(
    `select id, from_account_id, to_account_id, amount_minor::text, transferred_on, reference, journal_entry_id
       from account_transfers where business_id = $1 and id = $2`,
    [context.businessId, transferId],
  );
  const row = rows[0];
  if (!row) throw new NotFoundError("Transfer not found");
  return {
    id: row.id,
    fromAccountId: row.from_account_id,
    toAccountId: row.to_account_id,
    amountMinor: row.amount_minor,
    transferredOn: isoDate(row.transferred_on),
    reference: row.reference,
    journalEntryId: row.journal_entry_id,
  };
}

export async function listTransfers(
  db: Db,
  context: PermissionContext,
  limit = 50,
): Promise<AccountTransfer[]> {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ id: string }>(
      `select id from account_transfers where business_id = $1
        order by transferred_on desc, created_at desc
        limit $2`,
      [context.businessId, Math.min(Math.max(limit, 1), 200)],
    );
    const transfers: AccountTransfer[] = [];
    for (const row of rows) transfers.push(await transferInTx(tx, context, row.id));
    return transfers;
  });
}

async function statementInTx(tx: Tx, context: PermissionContext, accountId: string): Promise<AccountStatement> {
  const account = await readAccount(tx, context.businessId, accountId);
  const business = await businessSettings(tx, context.businessId);
  const rows = await tx.query<{
    id: string;
    date: string | Date;
    entry_no: string;
    memo: string;
    source_type: string;
    debit_minor: string;
    credit_minor: string;
  }>(
    `select e.id, e.entry_date as date, e.entry_no::text, e.memo, e.source_type,
            l.debit_minor::text, l.credit_minor::text
       from journal_lines l
       join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
      where l.business_id = $1 and l.account_id = $2
      order by e.entry_date asc, e.entry_no asc, l.id asc`,
    [context.businessId, accountId],
  );
  let running = 0n;
  return {
    account: { id: account.id, code: account.code, name: account.name },
    currency: business.currency,
    openingMinor: "0",
    closingMinor: rows.reduce((sum, row) => sum + BigInt(row.debit_minor) - BigInt(row.credit_minor), 0n).toString(),
    closingLabel: formatMoney(
      rows.reduce((sum, row) => sum + BigInt(row.debit_minor) - BigInt(row.credit_minor), 0n),
      business.currency,
    ),
    lines: rows.map((row) => {
      running += BigInt(row.debit_minor) - BigInt(row.credit_minor);
      return {
        id: row.id,
        date: isoDate(row.date),
        entryNo: row.entry_no,
        memo: row.memo,
        sourceType: row.source_type,
        debitMinor: row.debit_minor,
        creditMinor: row.credit_minor,
        balanceMinor: running.toString(),
      };
    }),
  };
}
