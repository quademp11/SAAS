/**
 * Ledger service. Posting happens in one transaction with its business record
 * and its audit row; the database additionally refuses unbalanced entries at
 * commit and refuses UPDATE/DELETE on posted history.
 *
 * `postEntryInTx` is the form invoices, payments and credit notes use: their
 * document row and the journal entry must commit together or not at all.
 */

import { assertBalanced, totals, trialBalance, type TrialBalanceRow } from "@/domain/ledger";
import { recordAudit } from "./audit";
import { withTenant, type Db, type Tx } from "./db";
import { ConflictError, ValidationError } from "./errors";
import type { PermissionContext } from "./rbac";

export type PostLine = { accountId: string; debitMinor: bigint; creditMinor: bigint };

export type PostEntryInput = {
  entryDate: string;
  memo?: string;
  lines: PostLine[];
  idempotencyKey?: string;
  sourceType?: string;
  sourceId?: string;
};

export type PostedEntry = {
  id: string;
  entryNo: string;
  entryDate: string;
  memo: string;
  replayed: boolean;
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function assertDate(value: string): void {
  if (!DATE_PATTERN.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new ValidationError("Entry date must be a calendar date (YYYY-MM-DD)");
  }
}

async function nextEntryNo(tx: Tx, businessId: string): Promise<string> {
  const rows = await tx.query<{ entry_no: string }>(
    `insert into number_sequences (business_id, scope, next_value)
     values ($1, 'journal', 2)
     on conflict (business_id, scope)
     do update set next_value = number_sequences.next_value + 1
     returning next_value - 1 as entry_no`,
    [businessId],
  );
  const entryNo = rows[0]?.entry_no;
  if (entryNo === undefined || entryNo === null) throw new Error("Could not allocate a journal entry number");
  return String(entryNo);
}

/**
 * Allocate the next value of a per-business, per-scope sequence. The `insert …
 * on conflict … do update` holds a row lock, so two concurrent callers get two
 * different numbers and the sequence has no gap (a rolled-back transaction
 * gives its number back).
 */
export async function nextSequence(tx: Tx, businessId: string, scope: string): Promise<bigint> {
  const rows = await tx.query<{ value: string }>(
    `insert into number_sequences (business_id, scope, next_value)
     values ($1, $2, 2)
     on conflict (business_id, scope)
     do update set next_value = number_sequences.next_value + 1
     returning next_value - 1 as value`,
    [businessId, scope],
  );
  const value = rows[0]?.value;
  if (value === undefined || value === null) throw new Error(`Could not allocate a number for ${scope}`);
  return BigInt(value);
}

/** Post inside a transaction the caller already opened. */
export async function postEntryInTx(tx: Tx, context: PermissionContext, input: PostEntryInput): Promise<PostedEntry> {
  assertDate(input.entryDate);
  assertBalanced(input.lines);

  const idempotencyKey = input.idempotencyKey?.trim() || null;

  if (idempotencyKey) {
    const existing = await tx.query<{ id: string; entry_no: string; entry_date: string; memo: string }>(
      `select id, entry_no, entry_date, memo from journal_entries where business_id = $1 and idempotency_key = $2`,
      [context.businessId, idempotencyKey],
    );
    const entry = existing[0];
    if (entry) {
      return {
        id: entry.id,
        entryNo: String(entry.entry_no),
        entryDate: String(entry.entry_date),
        memo: entry.memo,
        replayed: true,
      };
    }
  }

  const accountIds = [...new Set(input.lines.map((line) => line.accountId))];
  const found = await tx.query<{ id: string }>(
    `select id from accounts where business_id = $1 and id = any($2::uuid[])`,
    [context.businessId, accountIds],
  );
  if (found.length !== accountIds.length) {
    throw new ValidationError("Every line must reference an account in this business");
  }

  const entryNo = await nextEntryNo(tx, context.businessId);
  const entries = await tx.query<{ id: string }>(
    `insert into journal_entries
       (business_id, entry_no, entry_date, memo, source_type, source_id, idempotency_key, posted_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     returning id`,
    [
      context.businessId,
      entryNo,
      input.entryDate,
      input.memo?.trim() ?? "",
      input.sourceType ?? "manual",
      input.sourceId ?? null,
      idempotencyKey,
      context.userId,
    ],
  );
  const entryId = entries[0]?.id;
  if (!entryId) throw new Error("Could not create the journal entry");

  for (const line of input.lines) {
    await tx.query(
      `insert into journal_lines (business_id, entry_id, account_id, debit_minor, credit_minor, currency)
       values ($1, $2, $3, $4, $5, (select currency from businesses where id = $1))`,
      [context.businessId, entryId, line.accountId, line.debitMinor.toString(), line.creditMinor.toString()],
    );
  }

  await recordAudit(tx, {
    businessId: context.businessId,
    actorUserId: context.userId,
    action: "journal.post",
    entity: "journal_entry",
    entityId: entryId,
    after: {
      entryNo,
      entryDate: input.entryDate,
      memo: input.memo ?? "",
      lines: input.lines.map((line) => ({
        accountId: line.accountId,
        debitMinor: line.debitMinor.toString(),
        creditMinor: line.creditMinor.toString(),
      })),
    },
  });

  return { id: entryId, entryNo, entryDate: input.entryDate, memo: input.memo ?? "", replayed: false };
}

export async function postEntry(db: Db, context: PermissionContext, input: PostEntryInput): Promise<PostedEntry> {
  const idempotencyKey = input.idempotencyKey?.trim() || null;

  try {
    return await withTenant(db, context, (tx) => postEntryInTx(tx, context, input));
  } catch (error) {
    // Two concurrent retries of the same intent: return the winner's entry.
    if (idempotencyKey && isUniqueViolation(error)) {
      return withTenant(db, context, async (tx) => {
        const rows = await tx.query<{ id: string; entry_no: string; entry_date: string; memo: string }>(
          `select id, entry_no, entry_date, memo from journal_entries where business_id = $1 and idempotency_key = $2`,
          [context.businessId, idempotencyKey],
        );
        const entry = rows[0];
        if (!entry) throw new ConflictError("Could not resolve the duplicate entry");
        return {
          id: entry.id,
          entryNo: String(entry.entry_no),
          entryDate: String(entry.entry_date),
          memo: entry.memo,
          replayed: true,
        };
      });
    }
    throw error;
  }
}

export async function loadTrialBalance(db: Db, context: PermissionContext) {
  return withTenant(db, context, async (tx) => {
    const accounts = await tx.query<{ id: string; code: string; name: string; type: string }>(
      `select id, code, name, type from accounts where business_id = $1 order by code asc`,
      [context.businessId],
    );
    const lines = await tx.query<{ account_id: string; debit_minor: string; credit_minor: string }>(
      `select account_id, debit_minor::text, credit_minor::text
       from journal_lines where business_id = $1`,
      [context.businessId],
    );

    const rows = trialBalance(
      accounts,
      lines.map((line) => ({
        accountId: line.account_id,
        debitMinor: BigInt(line.debit_minor),
        creditMinor: BigInt(line.credit_minor),
      })),
    );

    const sum = rows.reduce((total, row) => total + row.balanceMinor, 0n);
    if (sum !== 0n) {
      // A non-zero trial balance is a P0 in the product; surface it loudly.
      throw new Error(`Trial balance does not sum to zero (${sum.toString()})`);
    }

    return rows.map((row: TrialBalanceRow) => ({
      accountId: row.accountId,
      code: row.code,
      name: row.name,
      type: row.type,
      debitMinor: row.debitMinor.toString(),
      creditMinor: row.creditMinor.toString(),
      balanceMinor: row.balanceMinor.toString(),
    }));
  });
}

export async function entryTotals(db: Db, context: PermissionContext, entryId: string) {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ debit_minor: string; credit_minor: string }>(
      `select debit_minor::text, credit_minor::text from journal_lines where business_id = $1 and entry_id = $2`,
      [context.businessId, entryId],
    );
    return totals(
      rows.map((row) => ({
        accountId: entryId,
        debitMinor: BigInt(row.debit_minor),
        creditMinor: BigInt(row.credit_minor),
      })),
    );
  });
}

export function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505";
}
