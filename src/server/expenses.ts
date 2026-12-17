/**
 * Expenses: money that left a cash, bank or wallet account.
 *
 * Every posted expense has one balanced journal entry, written in the same
 * transaction as the expense row. The posting is:
 *
 *   debit  the category's expense account   net amount
 *   debit  tax payable (2100)               recoverable tax only
 *   credit the money account                the full amount paid
 *
 * When the tax is not recoverable it stays inside the expense: the expense
 * account is debited with net + tax. A reversal is a new linked row with the
 * opposite entry; a posted expense is never edited or deleted.
 *
 * Above the business's approval threshold an expense waits as `pending` and
 * posts only when an approver accepts it. The approver and the time are stored.
 */

import { formatMoney, taxInclusive } from "@/domain/money";
import { recordAudit } from "./audit";
import { withTenant, type Db, type Tx } from "./db";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { assertDate, businessSettings, localToday } from "./invoices";
import { postEntryInTx, type PostLine } from "./ledger";
import type { PermissionContext } from "./rbac";

export type ExpenseStatus = "pending" | "posted" | "rejected";

export type ExpenseInput = {
  categoryId: string;
  amountMinor: bigint;
  spentOn?: string;
  taxRateBp?: number;
  taxRecoverable?: boolean;
  payee?: string;
  description?: string;
  reference?: string;
  notes?: string;
  accountId?: string;
  idempotencyKey?: string;
};

export type ExpenseRow = {
  id: string;
  spent_on: string | Date;
  category_id: string;
  category_name: string;
  category_account_id: string;
  payee: string;
  description: string;
  reference: string;
  notes: string;
  amount_minor: string;
  tax_rate_bp: number;
  tax_minor: string;
  net_minor: string;
  tax_recoverable: boolean;
  account_id: string;
  account_name: string;
  status: ExpenseStatus;
  journal_entry_id: string | null;
  reverses_expense_id: string | null;
  recurring_template_id: string | null;
  period_key: string | null;
  rejection_reason: string;
  approved_by_user_id: string | null;
  approved_at: string | Date | null;
  created_by_user_id: string;
  created_at: string | Date;
  reversed_by_expense_id: string | null;
};

export type ExpenseDetail = {
  id: string;
  spentOn: string;
  status: ExpenseStatus;
  categoryId: string;
  categoryName: string;
  accountId: string;
  accountName: string;
  payee: string;
  description: string;
  reference: string;
  notes: string;
  currency: string;
  amountMinor: string;
  netMinor: string;
  taxMinor: string;
  taxRateBp: number;
  taxRecoverable: boolean;
  amountLabel: string;
  taxLabel: string;
  journalEntryId: string | null;
  reversesExpenseId: string | null;
  reversedByExpenseId: string | null;
  recurringTemplateId: string | null;
  rejectionReason: string;
  approvedByUserId: string | null;
  approvedAt: string | null;
  attachments: {
    id: string;
    filename: string;
    contentType: string;
    sizeBytes: number;
    sha256: string;
    href: string;
  }[];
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

function isoMoment(value: string | Date | null): string | null {
  if (value === null) return null;
  return typeof value === "string" ? value : value.toISOString();
}

export function taxSplit(amountMinor: bigint, rateBp: number): { taxMinor: bigint; netMinor: bigint } {
  if (!Number.isInteger(rateBp) || rateBp < 0 || rateBp > 10000) {
    throw new ValidationError("Tax rate must be a whole percentage between 0 and 100");
  }
  if (amountMinor <= 0n) throw new ValidationError("An expense must be more than zero");
  const taxMinor = rateBp === 0 ? 0n : taxInclusive(amountMinor, rateBp);
  return { taxMinor, netMinor: amountMinor - taxMinor };
}

/** Sanitise an upload name: no path, no control characters, a plain extension. */
export function safeAttachmentName(input: string): string {
  const base = input.split(/[\\/]/).pop() ?? "attachment";
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[^A-Za-z0-9._ -]/g, "_")
    .replace(/\.{2,}/g, ".")
    .trim()
    .slice(0, 200);
  return cleaned === "" || cleaned === "." ? "attachment" : cleaned;
}

/* ------------------------------------------------------------- categories */

export type ExpenseCategory = {
  id: string;
  name: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  archived: boolean;
};

export async function listExpenseCategories(
  db: Db,
  context: PermissionContext,
): Promise<ExpenseCategory[]> {
  return withTenant(db, context, (tx) => listCategoriesInTx(tx, context.businessId));
}

async function listCategoriesInTx(tx: Tx, businessId: string): Promise<ExpenseCategory[]> {
  const rows = await tx.query<{
    id: string;
    name: string;
    account_id: string;
    account_code: string;
    account_name: string;
    archived: boolean;
  }>(
    `select c.id, c.name, c.account_id, a.code as account_code, a.name as account_name, c.archived
       from expense_categories c
       join accounts a on a.business_id = c.business_id and a.id = c.account_id
      where c.business_id = $1
      order by c.archived asc, c.name asc`,
    [businessId],
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    accountId: row.account_id,
    accountCode: row.account_code,
    accountName: row.account_name,
    archived: row.archived,
  }));
}

export async function createExpenseCategory(
  db: Db,
  context: PermissionContext,
  input: { name: string; accountId?: string },
): Promise<ExpenseCategory> {
  const name = input.name.trim();
  if (name.length < 1 || name.length > 60) {
    throw new ValidationError("Category name must be 1–60 characters");
  }
  try {
    return await withTenant(db, context, async (tx) => {
      const accountId =
        input.accountId ??
        (
          await tx.query<{ id: string }>(
            `select id from accounts where business_id = $1 and code = '6000'`,
            [context.businessId],
          )
        )[0]?.id;
      if (!accountId) throw new ValidationError("Choose an expense account");

      const accounts = await tx.query<{ id: string; type: string }>(
        `select id, type from accounts where business_id = $1 and id = $2`,
        [context.businessId, accountId],
      );
      if (!accounts[0]) throw new ValidationError("That account is not in this business");
      if (accounts[0].type !== "expense") {
        throw new ValidationError("An expense category must post to an expense account");
      }

      const inserted = await tx.query<{ id: string }>(
        `insert into expense_categories (business_id, name, account_id) values ($1, $2, $3) returning id`,
        [context.businessId, name, accountId],
      );
      const id = inserted[0]?.id;
      if (!id) throw new Error("Could not create the category");

      await recordAudit(tx, {
        businessId: context.businessId,
        actorUserId: context.userId,
        action: "expense_category.create",
        entity: "expense_category",
        entityId: id,
        after: { name, accountId },
      });
      const categories = await listCategoriesInTx(tx, context.businessId);
      return categories.find((category) => category.id === id)!;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ConflictError("A category with that name already exists");
    throw error;
  }
}

/* --------------------------------------------------------------- expenses */

async function readExpenseRow(tx: Tx, businessId: string, expenseId: string): Promise<ExpenseRow> {
  const rows = await tx.query<ExpenseRow>(
    `select e.*, c.name as category_name, c.account_id as category_account_id,
            a.name as account_name,
            (select r.id from expenses r
              where r.business_id = e.business_id and r.reverses_expense_id = e.id limit 1) as reversed_by_expense_id
       from expenses e
       join expense_categories c on c.business_id = e.business_id and c.id = e.category_id
       join accounts a on a.business_id = e.business_id and a.id = e.account_id
      where e.business_id = $1 and e.id = $2`,
    [businessId, expenseId],
  );
  const row = rows[0];
  if (!row) throw new NotFoundError("Expense not found");
  return row;
}

async function attachmentsFor(tx: Tx, businessId: string, expenseId: string): Promise<ExpenseDetail["attachments"]> {
  const rows = await tx.query<{
    id: string;
    filename: string;
    content_type: string;
    size_bytes: string;
    sha256: string;
  }>(
    `select id, filename, content_type, size_bytes::text, sha256
       from expense_attachments where business_id = $1 and expense_id = $2
      order by created_at asc`,
    [businessId, expenseId],
  );
  return rows.map((row) => ({
    id: row.id,
    filename: row.filename,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes),
    sha256: row.sha256,
    href: `/api/businesses/${businessId}/expenses/${expenseId}/attachments/${row.id}`,
  }));
}

async function toDetail(tx: Tx, businessId: string, row: ExpenseRow): Promise<ExpenseDetail> {
  const business = await businessSettings(tx, businessId);
  return {
    id: row.id,
    spentOn: isoDate(row.spent_on),
    status: row.status,
    categoryId: row.category_id,
    categoryName: row.category_name,
    accountId: row.account_id,
    accountName: row.account_name,
    payee: row.payee,
    description: row.description,
    reference: row.reference,
    notes: row.notes,
    currency: business.currency,
    amountMinor: String(row.amount_minor),
    netMinor: String(row.net_minor),
    taxMinor: String(row.tax_minor),
    taxRateBp: Number(row.tax_rate_bp),
    taxRecoverable: row.tax_recoverable,
    amountLabel: formatMoney(BigInt(row.amount_minor), business.currency),
    taxLabel: formatMoney(BigInt(row.tax_minor), business.currency),
    journalEntryId: row.journal_entry_id,
    reversesExpenseId: row.reverses_expense_id,
    reversedByExpenseId: row.reversed_by_expense_id,
    recurringTemplateId: row.recurring_template_id,
    rejectionReason: row.rejection_reason,
    approvedByUserId: row.approved_by_user_id,
    approvedAt: isoMoment(row.approved_at),
    attachments: await attachmentsFor(tx, businessId, row.id),
  };
}

async function postExpenseEntry(
  tx: Tx,
  context: PermissionContext,
  row: ExpenseRow,
  options: { reverse?: boolean } = {},
): Promise<string> {
  const business = await businessSettings(tx, context.businessId);
  const amount = BigInt(row.amount_minor);
  const tax = BigInt(row.tax_minor);
  const net = BigInt(row.net_minor);
  const recoverable = row.tax_recoverable;

  const expenseDebit = recoverable ? net : net + tax;
  const taxDebit = recoverable ? tax : 0n;

  const lines: PostLine[] = options.reverse
    ? [
        { accountId: row.account_id, debitMinor: amount, creditMinor: 0n },
        { accountId: row.category_account_id, debitMinor: 0n, creditMinor: expenseDebit },
        { accountId: business.taxAccountId, debitMinor: 0n, creditMinor: taxDebit },
      ]
    : [
        { accountId: row.category_account_id, debitMinor: expenseDebit, creditMinor: 0n },
        { accountId: business.taxAccountId, debitMinor: taxDebit, creditMinor: 0n },
        { accountId: row.account_id, debitMinor: 0n, creditMinor: amount },
      ];

  const entry = await postEntryInTx(tx, context, {
    entryDate: isoDate(row.spent_on),
    memo: `${options.reverse ? "Reversal of expense" : "Expense"}: ${row.payee || row.description || row.category_name}`,
    lines: lines.filter((line) => line.debitMinor > 0n || line.creditMinor > 0n),
    sourceType: options.reverse ? "expense_reversal" : "expense",
    sourceId: row.id,
    idempotencyKey: `expense:${row.id}:post`,
  });
  return entry.id;
}

type CreateOptions = {
  recurringTemplateId?: string | null;
  periodKey?: string | null;
};

/** Created inside a caller's transaction; used by the cron worker too. */
export async function createExpenseInTx(
  tx: Tx,
  context: PermissionContext,
  input: ExpenseInput,
  options: CreateOptions = {},
): Promise<string> {
  const business = await businessSettings(tx, context.businessId);
  const spentOn = input.spentOn ?? localToday(business.timezone);
  assertDate(spentOn, "Expense date");
  if (input.amountMinor <= 0n) throw new ValidationError("An expense must be more than zero");

  const { taxMinor, netMinor } = taxSplit(input.amountMinor, input.taxRateBp ?? 0);
  const taxRecoverable = input.taxRecoverable ?? true;

  const categories = await tx.query<{
    id: string;
    name: string;
    account_id: string;
    archived: boolean;
    account_type: string;
  }>(
    `select c.id, c.name, c.account_id, c.archived, a.type as account_type
       from expense_categories c
       join accounts a on a.business_id = c.business_id and a.id = c.account_id
      where c.business_id = $1 and c.id = $2`,
    [context.businessId, input.categoryId],
  );
  const category = categories[0];
  if (!category) throw new ValidationError("Choose an expense category");
  if (category.archived) throw new ConflictError("That category is archived");
  if (category.account_type !== "expense") {
    throw new ValidationError("The category's account is not an expense account");
  }

  const accountId =
    input.accountId ??
    (
      await tx.query<{ id: string }>(
        `select id from accounts
          where business_id = $1 and type = 'asset' and code in ('1000', '1010', '1020')
          order by code limit 1`,
        [context.businessId],
      )
    )[0]?.id;
  if (!accountId) throw new ValidationError("Choose the account the money left");
  const accounts = await tx.query<{ id: string; type: string }>(
    `select id, type from accounts where business_id = $1 and id = $2`,
    [context.businessId, accountId],
  );
  if (!accounts[0]) throw new ValidationError("That money account is not in this business");
  if (accounts[0].type !== "asset") throw new ValidationError("Money must leave an asset account");

  const thresholdRows = await tx.query<{ threshold: string }>(
    `select expense_approval_threshold_minor::text as threshold from businesses where id = $1`,
    [context.businessId],
  );
  const threshold = BigInt(thresholdRows[0]?.threshold ?? "0");
  const needsApproval = threshold > 0n && input.amountMinor > threshold;
  const status: ExpenseStatus = needsApproval ? "pending" : "posted";

  const inserted = await tx.query<{ id: string }>(
    `insert into expenses
       (business_id, spent_on, category_id, payee, description, reference, notes,
        amount_minor, tax_rate_bp, tax_minor, net_minor, tax_recoverable, account_id,
        status, recurring_template_id, period_key, idempotency_key, created_by_user_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     returning id`,
    [
      context.businessId,
      spentOn,
      category.id,
      input.payee?.trim() ?? "",
      input.description?.trim() ?? "",
      input.reference?.trim() ?? "",
      input.notes?.trim() ?? "",
      input.amountMinor.toString(),
      input.taxRateBp ?? 0,
      taxMinor.toString(),
      netMinor.toString(),
      taxRecoverable,
      accountId,
      // Inserted as pending, then posted in the same transaction when no
      // approval is needed. The append-only trigger only allows a pending row
      // to move to posted or rejected.
      "pending",
      options.recurringTemplateId ?? null,
      options.periodKey ?? null,
      input.idempotencyKey?.trim() || null,
      context.userId,
    ],
  );
  const expenseId = inserted[0]?.id;
  if (!expenseId) throw new Error("Could not record the expense");

  if (status === "posted") {
    const row = await readExpenseRow(tx, context.businessId, expenseId);
    const entryId = await postExpenseEntry(tx, context, row);
    await tx.query(
      `update expenses set status = 'posted', journal_entry_id = $3 where business_id = $1 and id = $2`,
      [context.businessId, expenseId, entryId],
    );
  }

  await recordAudit(tx, {
    businessId: context.businessId,
    actorUserId: context.userId,
    action: "expense.create",
    entity: "expense",
    entityId: expenseId,
    after: {
      amountMinor: input.amountMinor.toString(),
      taxMinor: taxMinor.toString(),
      netMinor: netMinor.toString(),
      taxRecoverable,
      status,
      category: category.name,
      accountId,
    },
  });

  return expenseId;
}

export async function createExpense(
  db: Db,
  context: PermissionContext,
  input: ExpenseInput,
): Promise<ExpenseDetail> {
  const key = input.idempotencyKey?.trim() || null;
  try {
    return await withTenant(db, context, async (tx) => {
      if (key) {
        const existing = await tx.query<{ id: string }>(
          `select id from expenses where business_id = $1 and idempotency_key = $2`,
          [context.businessId, key],
        );
        if (existing[0]) return toDetail(tx, context.businessId, await readExpenseRow(tx, context.businessId, existing[0].id));
      }
      const id = await createExpenseInTx(tx, context, input);
      return toDetail(tx, context.businessId, await readExpenseRow(tx, context.businessId, id));
    });
  } catch (error) {
    if (key && isUniqueViolation(error)) {
      return withTenant(db, context, async (tx) => {
        const rows = await tx.query<{ id: string }>(
          `select id from expenses where business_id = $1 and idempotency_key = $2`,
          [context.businessId, key],
        );
        if (!rows[0]) throw new ConflictError("Could not resolve the duplicate expense");
        return toDetail(tx, context.businessId, await readExpenseRow(tx, context.businessId, rows[0].id));
      });
    }
    throw error;
  }
}

export async function getExpense(db: Db, context: PermissionContext, expenseId: string): Promise<ExpenseDetail> {
  return withTenant(db, context, async (tx) =>
    toDetail(tx, context.businessId, await readExpenseRow(tx, context.businessId, expenseId)),
  );
}

export async function listExpenses(
  db: Db,
  context: PermissionContext,
  options: { from?: string; to?: string; limit?: number } = {},
): Promise<{
  expenses: ExpenseDetail[];
  totals: { amountMinor: string; taxMinor: string; netMinor: string; pendingCount: number };
}> {
  return withTenant(db, context, async (tx) => {
    if (options.from) assertDate(options.from, "From date");
    if (options.to) assertDate(options.to, "To date");
    const rows = await tx.query<ExpenseRow>(
      `select e.*, c.name as category_name, c.account_id as category_account_id, a.name as account_name,
              (select r.id from expenses r
                where r.business_id = e.business_id and r.reverses_expense_id = e.id limit 1) as reversed_by_expense_id
         from expenses e
         join expense_categories c on c.business_id = e.business_id and c.id = e.category_id
         join accounts a on a.business_id = e.business_id and a.id = e.account_id
        where e.business_id = $1
          and ($2::date is null or e.spent_on >= $2::date)
          and ($3::date is null or e.spent_on <= $3::date)
        order by e.spent_on desc, e.created_at desc
        limit $4`,
      [
        context.businessId,
        options.from ?? null,
        options.to ?? null,
        Math.min(Math.max(options.limit ?? 200, 1), 500),
      ],
    );

    let amount = 0n;
    let tax = 0n;
    let net = 0n;
    let pending = 0;
    const expenses: ExpenseDetail[] = [];
    for (const row of rows) {
      if (row.status === "rejected") continue;
      const detail = await toDetail(tx, context.businessId, row);
      expenses.push(detail);
      const sign = row.reverses_expense_id === null ? 1n : -1n;
      amount += sign * BigInt(row.amount_minor);
      tax += sign * BigInt(row.tax_minor);
      net += sign * BigInt(row.net_minor);
      if (row.status === "pending") pending += 1;
    }

    return {
      expenses,
      totals: {
        amountMinor: amount.toString(),
        taxMinor: tax.toString(),
        netMinor: net.toString(),
        pendingCount: pending,
      },
    };
  });
}

export async function approveExpense(
  db: Db,
  context: PermissionContext,
  expenseId: string,
): Promise<ExpenseDetail> {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ status: ExpenseStatus }>(
      `select status from expenses where business_id = $1 and id = $2 for update`,
      [context.businessId, expenseId],
    );
    const current = rows[0];
    if (!current) throw new NotFoundError("Expense not found");
    if (current.status === "posted") return toDetail(tx, context.businessId, await readExpenseRow(tx, context.businessId, expenseId));
    if (current.status !== "pending") throw new ConflictError("That expense was rejected; it cannot be approved");

    const row = await readExpenseRow(tx, context.businessId, expenseId);
    const entryId = await postExpenseEntry(tx, context, row);
    await tx.query(
      `update expenses set status = 'posted', journal_entry_id = $3,
              approved_by_user_id = $4, approved_at = now()
        where business_id = $1 and id = $2`,
      [context.businessId, expenseId, entryId, context.userId],
    );

    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "expense.approve",
      entity: "expense",
      entityId: expenseId,
      before: { status: "pending" },
      after: { status: "posted", journalEntryId: entryId },
    });

    return toDetail(tx, context.businessId, await readExpenseRow(tx, context.businessId, expenseId));
  });
}

export async function rejectExpense(
  db: Db,
  context: PermissionContext,
  expenseId: string,
  reason?: string,
): Promise<ExpenseDetail> {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ status: ExpenseStatus }>(
      `select status from expenses where business_id = $1 and id = $2 for update`,
      [context.businessId, expenseId],
    );
    const current = rows[0];
    if (!current) throw new NotFoundError("Expense not found");
    if (current.status !== "pending") throw new ConflictError("Only a pending expense can be rejected");

    await tx.query(
      `update expenses set status = 'rejected', approved_by_user_id = $3, approved_at = now(),
              rejection_reason = $4
        where business_id = $1 and id = $2`,
      [context.businessId, expenseId, context.userId, reason?.trim() ?? ""],
    );
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "expense.reject",
      entity: "expense",
      entityId: expenseId,
      before: { status: "pending" },
      after: { status: "rejected", reason: reason?.trim() ?? "" },
    });
    return toDetail(tx, context.businessId, await readExpenseRow(tx, context.businessId, expenseId));
  });
}

export async function reverseExpense(
  db: Db,
  context: PermissionContext,
  expenseId: string,
  options: { reversedOn?: string; reason?: string } = {},
): Promise<ExpenseDetail> {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ status: ExpenseStatus; reverses_expense_id: string | null }>(
      `select status, reverses_expense_id from expenses where business_id = $1 and id = $2 for update`,
      [context.businessId, expenseId],
    );
    const original = rows[0];
    if (!original) throw new NotFoundError("Expense not found");
    if (original.status !== "posted") throw new ConflictError("Only a posted expense can be reversed");
    if (original.reverses_expense_id !== null) throw new ConflictError("A reversal cannot itself be reversed");

    const existing = await tx.query<{ id: string }>(
      `select id from expenses where business_id = $1 and reverses_expense_id = $2`,
      [context.businessId, expenseId],
    );
    if (existing[0]) throw new ConflictError("That expense has already been reversed");

    const row = await readExpenseRow(tx, context.businessId, expenseId);
    const business = await businessSettings(tx, context.businessId);
    const reversedOn = options.reversedOn ?? localToday(business.timezone);
    assertDate(reversedOn, "Reversal date");

    const inserted = await tx.query<{ id: string }>(
      `insert into expenses
         (business_id, spent_on, category_id, payee, description, reference, notes,
          amount_minor, tax_rate_bp, tax_minor, net_minor, tax_recoverable, account_id,
          status, reverses_expense_id, idempotency_key, created_by_user_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'pending',$14,$15,$16)
       returning id`,
      [
        context.businessId,
        reversedOn,
        row.category_id,
        row.payee,
        row.description,
        row.reference,
        options.reason?.trim() || `Reversal of expense ${row.id.slice(0, 8)}`,
        row.amount_minor,
        row.tax_rate_bp,
        row.tax_minor,
        row.net_minor,
        row.tax_recoverable,
        row.account_id,
        expenseId,
        `expense:${expenseId}:reverse`,
        context.userId,
      ],
    );
    const reversalId = inserted[0]?.id;
    if (!reversalId) throw new Error("Could not record the reversal");

    const reversalRow = await readExpenseRow(tx, context.businessId, reversalId);
    const entryId = await postExpenseEntry(tx, context, reversalRow, { reverse: true });
    await tx.query(
      `update expenses set status = 'posted', journal_entry_id = $3 where business_id = $1 and id = $2`,
      [context.businessId, reversalId, entryId],
    );

    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "expense.reverse",
      entity: "expense",
      entityId: reversalId,
      before: { reverses: expenseId, amountMinor: row.amount_minor },
      after: { journalEntryId: entryId, reason: options.reason?.trim() ?? "" },
    });

    return toDetail(tx, context.businessId, await readExpenseRow(tx, context.businessId, reversalId));
  });
}

/* ------------------------------------------------------------- thresholds */

export async function expenseApprovalThreshold(
  db: Db,
  context: PermissionContext,
): Promise<{ thresholdMinor: string; taxRecoverable: boolean }> {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ threshold: string; recoverable: boolean }>(
      `select expense_approval_threshold_minor::text as threshold,
              expense_tax_recoverable as recoverable
         from businesses where id = $1`,
      [context.businessId],
    );
    return {
      thresholdMinor: rows[0]?.threshold ?? "0",
      taxRecoverable: rows[0]?.recoverable ?? true,
    };
  });
}

export async function updateExpenseSettings(
  db: Db,
  context: PermissionContext,
  input: { approvalThresholdMinor?: bigint; taxRecoverable?: boolean },
): Promise<void> {
  await withTenant(db, context, async (tx) => {
    if (input.approvalThresholdMinor !== undefined && input.approvalThresholdMinor < 0n) {
      throw new ValidationError("The approval limit cannot be negative");
    }
    await tx.query(
      `update businesses set
         expense_approval_threshold_minor = coalesce($2::bigint, expense_approval_threshold_minor),
         expense_tax_recoverable = coalesce($3::boolean, expense_tax_recoverable)
       where id = $1`,
      [
        context.businessId,
        input.approvalThresholdMinor?.toString() ?? null,
        input.taxRecoverable ?? null,
      ],
    );
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "settings.expenses",
      entity: "business",
      entityId: context.businessId,
      after: {
        approvalThresholdMinor: input.approvalThresholdMinor?.toString() ?? null,
        taxRecoverable: input.taxRecoverable ?? null,
      },
    });
  });
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505";
}
