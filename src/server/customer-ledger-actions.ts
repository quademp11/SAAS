/**
 * The writes behind the customer ledger: an opening balance brought over from a
 * notebook, a bad-debt write-off, and its linked reversal.
 *
 * Each one inserts its document and posts a balanced journal entry in the same
 * transaction, so the receivable account and the statement can never disagree.
 * The rows are append-only in the database; nothing updates or deletes them.
 */

import { formatMoney } from "@/domain/money";
import { outstandingMinor } from "./customer-balance";
import { reminderEmail } from "./email/templates";
import { recordAudit } from "./audit";
import { withTenant, type Db, type Tx } from "./db";
import { enqueue } from "./email/queue";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { postEntryInTx } from "./ledger";
import type { PermissionContext } from "./rbac";
import { resolveBrand } from "./settings/resolve";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const OPENING_EQUITY_CODE = "3000";

function assertDate(value: string, label: string): void {
  if (!DATE_PATTERN.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new ValidationError(`${label} must be a calendar date (YYYY-MM-DD)`);
  }
}

function assertReason(value: string): string {
  const reason = value.trim();
  if (reason.length < 3 || reason.length > 200) throw new ValidationError("A reason of 3–200 characters is required");
  return reason;
}

function parseAmount(value: string | number | bigint): bigint {
  const amount = typeof value === "bigint" ? value : BigInt(String(value));
  if (amount <= 0n) throw new ValidationError("The amount must be more than zero");
  return amount;
}

async function accountId(tx: Tx, businessId: string, column: string, fallbackCode: string): Promise<string> {
  const rows = await tx.query<{ id: string | null }>(
    `select coalesce(b.${column}, (select a.id from accounts a where a.business_id = b.id and a.code = $2)) as id
       from businesses b where b.id = $1`,
    [businessId, fallbackCode],
  );
  const id = rows[0]?.id;
  if (!id) throw new ValidationError("This business has no posting account for that action");
  return id;
}

async function customerExists(tx: Tx, businessId: string, customerId: string): Promise<{ name: string; phone: string; email: string }> {
  const rows = await tx.query<{ name: string; phone: string; email: string }>(
    `select name, phone, email from customers where business_id = $1 and id = $2`,
    [businessId, customerId],
  );
  const customer = rows[0];
  if (!customer) throw new NotFoundError("Customer not found");
  return customer;
}

export async function recordOpeningBalance(
  db: Db,
  context: PermissionContext,
  customerId: string,
  input: { amountMinor: string | number | bigint; asOfDate: string; reason: string; idempotencyKey?: string },
): Promise<{ id: string; amountMinor: string; asOfDate: string }> {
  const amount = parseAmount(input.amountMinor);
  assertDate(input.asOfDate, "The opening balance date");
  const reason = assertReason(input.reason);
  const idempotencyKey = input.idempotencyKey?.trim() || null;

  return withTenant(db, context, async (tx) => {
    const customer = await customerExists(tx, context.businessId, customerId);

    if (idempotencyKey) {
      const existing = await tx.query<{ id: string; amount_minor: string; as_of_date: string }>(
        `select id, amount_minor, as_of_date from customer_opening_balances
          where business_id = $1 and idempotency_key = $2`,
        [context.businessId, idempotencyKey],
      );
      const row = existing[0];
      if (row) return { id: row.id, amountMinor: row.amount_minor, asOfDate: String(row.as_of_date).slice(0, 10) };
    }

    const receivable = await accountId(tx, context.businessId, "receivable_account_id", "1100");
    const equityRows = await tx.query<{ id: string }>(
      `select id from accounts where business_id = $1 and code = $2`,
      [context.businessId, OPENING_EQUITY_CODE],
    );
    const equity = equityRows[0]?.id;
    if (!equity) throw new ValidationError("This business has no opening balance equity account");

    const entry = await postEntryInTx(tx, context, {
      entryDate: input.asOfDate,
      memo: `Opening balance for ${customer.name}: ${reason}`,
      sourceType: "customer_opening_balance",
      lines: [
        { accountId: receivable, debitMinor: amount, creditMinor: 0n },
        { accountId: equity, debitMinor: 0n, creditMinor: amount },
      ],
    });

    const rows = await tx.query<{ id: string }>(
      `insert into customer_opening_balances
         (business_id, customer_id, as_of_date, amount_minor, reason, journal_entry_id, idempotency_key, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       returning id`,
      [context.businessId, customerId, input.asOfDate, amount.toString(), reason, entry.id, idempotencyKey, context.userId],
    );

    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "customer.opening_balance",
      entity: "customer",
      entityId: customerId,
      after: { amountMinor: amount.toString(), asOfDate: input.asOfDate, reason, journalEntryId: entry.id },
    });

    return { id: rows[0]!.id, amountMinor: amount.toString(), asOfDate: input.asOfDate };
  });
}

export async function writeOffCustomer(
  db: Db,
  context: PermissionContext,
  customerId: string,
  input: { amountMinor: string | number | bigint; writtenOffOn: string; reason: string; idempotencyKey?: string },
): Promise<{ id: string; amountMinor: string; writtenOffOn: string }> {
  const amount = parseAmount(input.amountMinor);
  assertDate(input.writtenOffOn, "The write-off date");
  const reason = assertReason(input.reason);
  const idempotencyKey = input.idempotencyKey?.trim() || null;

  return withTenant(db, context, async (tx) => {
    const customer = await customerExists(tx, context.businessId, customerId);

    if (idempotencyKey) {
      const existing = await tx.query<{ id: string; amount_minor: string; written_off_on: string }>(
        `select id, amount_minor, written_off_on from customer_write_offs
          where business_id = $1 and idempotency_key = $2`,
        [context.businessId, idempotencyKey],
      );
      const row = existing[0];
      if (row) return { id: row.id, amountMinor: row.amount_minor, writtenOffOn: String(row.written_off_on).slice(0, 10) };
    }

    // Lock the customer row so two tabs cannot both write off the same debt.
    await tx.query(`select id from customers where business_id = $1 and id = $2 for update`, [context.businessId, customerId]);
    const outstanding = await outstandingMinor(tx, context.businessId, customerId);
    if (outstanding <= 0n) throw new ConflictError("This customer owes nothing to write off");
    if (amount > outstanding) throw new ConflictError("A write-off cannot exceed what the customer owes");

    const receivable = await accountId(tx, context.businessId, "receivable_account_id", "1100");
    const badDebt = await accountId(tx, context.businessId, "bad_debt_account_id", "6400");

    const entry = await postEntryInTx(tx, context, {
      entryDate: input.writtenOffOn,
      memo: `Bad debt written off, ${customer.name}: ${reason}`,
      sourceType: "customer_write_off",
      lines: [
        { accountId: badDebt, debitMinor: amount, creditMinor: 0n },
        { accountId: receivable, debitMinor: 0n, creditMinor: amount },
      ],
    });

    const rows = await tx.query<{ id: string }>(
      `insert into customer_write_offs
         (business_id, customer_id, written_off_on, amount_minor, reason, journal_entry_id, idempotency_key, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       returning id`,
      [context.businessId, customerId, input.writtenOffOn, amount.toString(), reason, entry.id, idempotencyKey, context.userId],
    );

    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "customer.write_off",
      entity: "customer",
      entityId: customerId,
      before: { outstandingMinor: outstanding.toString() },
      after: { amountMinor: amount.toString(), writtenOffOn: input.writtenOffOn, reason, journalEntryId: entry.id },
    });

    return { id: rows[0]!.id, amountMinor: amount.toString(), writtenOffOn: input.writtenOffOn };
  });
}

export async function reverseWriteOff(
  db: Db,
  context: PermissionContext,
  customerId: string,
  writeOffId: string,
  input: { writtenOffOn: string; reason: string; idempotencyKey?: string },
): Promise<{ id: string; amountMinor: string }> {
  assertDate(input.writtenOffOn, "The reversal date");
  const reason = assertReason(input.reason);

  return withTenant(db, context, async (tx) => {
    const customer = await customerExists(tx, context.businessId, customerId);
    // No `for update`: the app role may only insert these rows, and the unique
    // index on reverses_write_off_id is what stops two reversals of one row.
    const original = await tx.query<{ id: string; amount_minor: string; reverses_write_off_id: string | null }>(
      `select id, amount_minor, reverses_write_off_id from customer_write_offs
        where business_id = $1 and customer_id = $2 and id = $3`,
      [context.businessId, customerId, writeOffId],
    );
    const row = original[0];
    if (!row) throw new NotFoundError("Write-off not found");
    if (row.reverses_write_off_id !== null) throw new ConflictError("A reversal cannot itself be reversed");
    const already = await tx.query<{ id: string }>(
      `select id from customer_write_offs where business_id = $1 and reverses_write_off_id = $2`,
      [context.businessId, writeOffId],
    );
    if (already[0]) throw new ConflictError("This write-off is already reversed");

    const amount = BigInt(row.amount_minor);
    const receivable = await accountId(tx, context.businessId, "receivable_account_id", "1100");
    const badDebt = await accountId(tx, context.businessId, "bad_debt_account_id", "6400");

    const entry = await postEntryInTx(tx, context, {
      entryDate: input.writtenOffOn,
      memo: `Write-off reversal, ${customer.name}: ${reason}`,
      sourceType: "customer_write_off_reversal",
      lines: [
        { accountId: receivable, debitMinor: amount, creditMinor: 0n },
        { accountId: badDebt, debitMinor: 0n, creditMinor: amount },
      ],
    });

    const rows = await tx.query<{ id: string }>(
      `insert into customer_write_offs
         (business_id, customer_id, written_off_on, amount_minor, reason, journal_entry_id, reverses_write_off_id, idempotency_key, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       returning id`,
      [
        context.businessId,
        customerId,
        input.writtenOffOn,
        amount.toString(),
        reason,
        entry.id,
        writeOffId,
        input.idempotencyKey?.trim() || null,
        context.userId,
      ],
    );

    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "customer.write_off.reverse",
      entity: "customer",
      entityId: customerId,
      after: { writeOffId, reversalId: rows[0]!.id, amountMinor: amount.toString(), journalEntryId: entry.id },
    });

    return { id: rows[0]!.id, amountMinor: amount.toString() };
  });
}

export type ReminderDraft = {
  text: string;
  whatsappUrl: string;
  emailQueued: boolean;
  to: string;
};

/**
 * Build the reminder. The WhatsApp link is a draft the owner opens; the email
 * is queued for the cron worker, never sent inside the request.
 */
export async function draftReminder(
  db: Db,
  context: PermissionContext,
  customerId: string,
  input: { channel: "email" | "whatsapp"; to?: string },
): Promise<ReminderDraft> {
  const brand = await resolveBrand({ db });

  return withTenant(db, context, async (tx) => {
    const customer = await customerExists(tx, context.businessId, customerId);
    const business = await tx.query<{ name: string; currency: string }>(
      `select name, currency from businesses where id = $1`,
      [context.businessId],
    );
    const outstanding = await outstandingMinor(tx, context.businessId, customerId);
    const currency = business[0]?.currency ?? "AED";
    const amount = `${currency} ${formatMoney(outstanding < 0n ? -outstanding : outstanding, currency)}`;
    const firstName = customer.name.split(/\s+/)[0] ?? customer.name;
    const owed = outstanding > 0n;
    const text = owed
      ? `Hello ${firstName}, a gentle reminder that ${amount} is outstanding on your account at ${business[0]?.name ?? ""}. You can pay by cash, card or bank transfer. Thank you.`
      : `Hello ${firstName}, your account at ${business[0]?.name ?? ""} is in credit by ${amount}. Use it on your next invoice. Thank you.`;

    const digits = customer.phone.replace(/[^0-9]/g, "");
    const whatsappUrl = `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;

    if (input.channel === "whatsapp") {
      await recordAudit(tx, {
        businessId: context.businessId,
        actorUserId: context.userId,
        action: "customer.reminder.draft",
        entity: "customer",
        entityId: customerId,
        after: { channel: "whatsapp", balanceMinor: outstanding.toString() },
      });
      return { text, whatsappUrl, emailQueued: false, to: "" };
    }

    const to = (input.to?.trim() || customer.email).trim();
    if (!to) throw new ValidationError("The customer has no email address; add one or send the WhatsApp message");

    await enqueue(tx, { to, ...reminderEmail({ businessName: business[0]?.name ?? "", amount, text }, brand) });
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "customer.reminder.email",
      entity: "customer",
      entityId: customerId,
      after: { channel: "email", to, balanceMinor: outstanding.toString() },
    });

    return { text, whatsappUrl, emailQueued: true, to };
  });
}
