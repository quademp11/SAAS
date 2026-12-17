/**
 * Payments and advance receipts.
 *
 * One payment can settle several invoices, part of one invoice, or no invoice
 * at all (an advance). The part that is not allocated becomes a customer
 * credit on account 2200 until someone applies it.
 *
 * Overpayment cannot happen silently: every affected invoice is locked with
 * `select … for update` and its balance is recomputed from its allocations
 * inside the same transaction, so a second tab or a retry sees the money that
 * is already there.
 */

import { recordAudit } from "./audit";
import { withTenant, type Db, type Tx } from "./db";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { businessSettings, assertDate, localToday, minorFrom } from "./invoices";
import { postEntryInTx, type PostLine } from "./ledger";
import type { PermissionContext } from "./rbac";

export type AllocationInput = { invoiceId: string; amountMinor: bigint };

export type PaymentInput = {
  methodId: string;
  amountMinor: bigint;
  paidOn?: string;
  reference?: string;
  notes?: string;
  customerId?: string | null;
  allocations?: AllocationInput[];
  idempotencyKey?: string;
};

export type PaymentDetail = {
  id: string;
  amountMinor: string;
  currency: string;
  paidOn: string;
  reference: string;
  notes: string;
  methodId: string;
  methodName: string;
  customerId: string | null;
  unappliedMinor: string;
  reversesPaymentId: string | null;
  reversedByPaymentId: string | null;
  allocations: { invoiceId: string; invoiceNumber: string | null; amountMinor: string; direction: string }[];
};

type PaymentRow = {
  id: string;
  amount_minor: string;
  currency: string;
  paid_on: string | Date;
  reference: string;
  notes: string;
  method_id: string;
  customer_id: string | null;
  reverses_payment_id: string | null;
  idempotency_key: string | null;
};

type LockedInvoice = {
  id: string;
  number: string | null;
  currency: string;
  total_minor: string;
  credited_minor: string;
  finalized_at: string | Date | null;
  allocated: string;
};

function isoDate(value: string | Date): string {
  if (typeof value === "string") return value.slice(0, 10);
  const useUtc = value.getUTCHours() === 0 && value.getUTCMinutes() === 0 && value.getUTCSeconds() === 0 && value.getUTCMilliseconds() === 0;
  const year = useUtc ? value.getUTCFullYear() : value.getFullYear();
  const month = String((useUtc ? value.getUTCMonth() : value.getMonth()) + 1).padStart(2, "0");
  const day = String(useUtc ? value.getUTCDate() : value.getDate()).padStart(2, "0");
  return `${String(year).padStart(4, "0")}-${month}-${day}`;
}

async function lockInvoices(tx: Tx, businessId: string, ids: string[]): Promise<Map<string, LockedInvoice>> {
  if (ids.length === 0) return new Map();
  // Lock first, then read the allocated sums in a second statement. Both tabs
  // start with the same view; the loser of this lock waits for the winner to
  // commit, and its next statement then sees the winner's allocation. Reading
  // the sum inside the locking statement kept the old view, so both tabs
  // passed the balance check and the invoice was paid twice.
  const rows = await tx.query<Omit<LockedInvoice, "allocated">>(
    `select i.id, i.number, i.currency, i.total_minor::text, i.credited_minor::text, i.finalized_at
       from invoices i
      where i.business_id = $1 and i.id = any($2::uuid[])
      order by i.id
      for update`,
    [businessId, ids],
  );
  const allocated = await tx.query<{ invoice_id: string; allocated: string }>(
    `select a.invoice_id,
            sum(case a.direction when 'apply' then a.amount_minor else -a.amount_minor end)::text as allocated
       from payment_allocations a
      where a.business_id = $1 and a.invoice_id = any($2::uuid[])
      group by a.invoice_id`,
    [businessId, ids],
  );
  const sums = new Map(allocated.map((row) => [row.invoice_id, row.allocated]));
  return new Map(rows.map((row) => [row.id, { ...row, allocated: sums.get(row.id) ?? "0" }]));
}

function invoiceBalance(invoice: LockedInvoice): bigint {
  const balance = BigInt(invoice.total_minor) - BigInt(invoice.allocated) - BigInt(invoice.credited_minor);
  return balance > 0n ? balance : 0n;
}

async function postPaymentLines(
  tx: Tx,
  context: PermissionContext,
  input: { entryDate: string; memo: string; amountMinor: bigint; methodAccountId: string; appliedMinor: bigint; unappliedMinor: bigint; idempotencyKey: string; paymentId: string; reverse?: boolean },
): Promise<string> {
  const business = await businessSettings(tx, context.businessId);
  const lines: PostLine[] = input.reverse
    ? [
        { accountId: business.receivableAccountId, debitMinor: input.appliedMinor, creditMinor: 0n },
        { accountId: business.advanceAccountId, debitMinor: input.unappliedMinor, creditMinor: 0n },
        { accountId: input.methodAccountId, debitMinor: 0n, creditMinor: input.amountMinor },
      ]
    : [
        { accountId: input.methodAccountId, debitMinor: input.amountMinor, creditMinor: 0n },
        { accountId: business.receivableAccountId, debitMinor: 0n, creditMinor: input.appliedMinor },
        { accountId: business.advanceAccountId, debitMinor: 0n, creditMinor: input.unappliedMinor },
      ];
  const entry = await postEntryInTx(tx, context, {
    entryDate: input.entryDate,
    memo: input.memo,
    lines: lines.filter((line) => line.debitMinor > 0n || line.creditMinor > 0n),
    sourceType: "payment",
    sourceId: input.paymentId,
    idempotencyKey: input.idempotencyKey,
  });
  return entry.id;
}

export async function createPayment(db: Db, context: PermissionContext, input: PaymentInput): Promise<PaymentDetail> {
  if (input.amountMinor <= 0n) throw new ValidationError("A payment must be more than zero");
  const key = input.idempotencyKey?.trim() || null;

  try {
    return await withTenant(db, context, async (tx) => {
      if (key) {
        const existing = await tx.query<{ id: string }>(
          `select id from payments where business_id = $1 and idempotency_key = $2`,
          [context.businessId, key],
        );
        if (existing[0]) return getPaymentInTx(tx, context, existing[0].id);
      }

      const business = await businessSettings(tx, context.businessId);
      const paidOn = input.paidOn ?? localToday(business.timezone);
      assertDate(paidOn, "Payment date");

      const methods = await tx.query<{ id: string; name: string; account_id: string }>(
        `select id, name, account_id from payment_methods
          where business_id = $1 and id = $2 and active`,
        [context.businessId, input.methodId],
      );
      const method = methods[0];
      if (!method) throw new ValidationError("Choose an active payment method");

      const allocations = (input.allocations ?? []).filter((allocation) => allocation.amountMinor > 0n);
      const applied = allocations.reduce((sum, allocation) => sum + allocation.amountMinor, 0n);
      if (applied > input.amountMinor) {
        throw new ValidationError("The invoice allocations add up to more than the payment");
      }

      const locked = await lockInvoices(tx, context.businessId, allocations.map((allocation) => allocation.invoiceId));
      for (const allocation of allocations) {
        const invoice = locked.get(allocation.invoiceId);
        if (!invoice) throw new ValidationError("An invoice on this payment does not exist in this business");
        if (invoice.finalized_at === null) throw new ConflictError("Finalize the invoice before you take a payment for it");
        if (invoice.currency !== business.currency) throw new ConflictError("The invoice uses another currency");
        if (allocation.amountMinor > invoiceBalance(invoice)) {
          throw new ConflictError("That payment is more than the invoice still owes; the other part would be a credit");
        }
      }

      const inserted = await tx.query<{ id: string }>(
        `insert into payments
           (business_id, customer_id, method_id, amount_minor, currency, paid_on, reference, notes,
            idempotency_key, created_by_user_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         returning id`,
        [
          context.businessId,
          input.customerId ?? null,
          method.id,
          input.amountMinor.toString(),
          business.currency,
          paidOn,
          input.reference?.trim() ?? "",
          input.notes?.trim() ?? "",
          key,
          context.userId,
        ],
      );
      const paymentId = inserted[0]?.id;
      if (!paymentId) throw new Error("Could not record the payment");

      for (const allocation of allocations) {
        await tx.query(
          `insert into payment_allocations (business_id, payment_id, invoice_id, amount_minor, direction)
           values ($1, $2, $3, $4, 'apply')`,
          [context.businessId, paymentId, allocation.invoiceId, allocation.amountMinor.toString()],
        );
      }
      for (const allocation of allocations) {
        await tx.query(
          `update invoices i
              set paid_minor = coalesce((select sum(case a.direction when 'apply' then a.amount_minor else -a.amount_minor end)
                                           from payment_allocations a
                                          where a.business_id = i.business_id and a.invoice_id = i.id), 0)
            where i.business_id = $1 and i.id = $2`,
          [context.businessId, allocation.invoiceId],
        );
      }

      const unapplied = input.amountMinor - applied;
      const entryId = await postPaymentLines(tx, context, {
        entryDate: paidOn,
        memo: `Payment ${input.reference?.trim() || paymentId.slice(0, 8)}`,
        amountMinor: input.amountMinor,
        methodAccountId: method.account_id,
        appliedMinor: applied,
        unappliedMinor: unapplied,
        idempotencyKey: `payment:${paymentId}:post`,
        paymentId,
      });
      await tx.query(`update payments set journal_entry_id = $3 where business_id = $1 and id = $2`, [
        context.businessId,
        paymentId,
        entryId,
      ]);

      await recordAudit(tx, {
        businessId: context.businessId,
        actorUserId: context.userId,
        action: "payment.create",
        entity: "payment",
        entityId: paymentId,
        after: {
          amountMinor: input.amountMinor.toString(),
          appliedMinor: applied.toString(),
          unappliedMinor: unapplied.toString(),
          method: method.name,
        },
      });

      return getPaymentInTx(tx, context, paymentId);
    });
  } catch (error) {
    if (key && isUniqueViolation(error)) {
      return withTenant(db, context, async (tx) => {
        const rows = await tx.query<{ id: string }>(
          `select id from payments where business_id = $1 and idempotency_key = $2`,
          [context.businessId, key],
        );
        if (!rows[0]) throw new ConflictError("Could not resolve the duplicate payment");
        return getPaymentInTx(tx, context, rows[0].id);
      });
    }
    throw error;
  }
}

export async function getPaymentInTx(tx: Tx, context: PermissionContext, paymentId: string): Promise<PaymentDetail> {
  const rows = await tx.query<PaymentRow & { method_name: string; reversed_by: string | null; journal_entry_id: string | null }>(
    `select p.*, m.name as method_name,
            (select r.id from payments r where r.business_id = p.business_id and r.reverses_payment_id = p.id limit 1) as reversed_by
       from payments p
       join payment_methods m on m.business_id = p.business_id and m.id = p.method_id
      where p.business_id = $1 and p.id = $2`,
    [context.businessId, paymentId],
  );
  const payment = rows[0];
  if (!payment) throw new NotFoundError("Payment not found");

  const allocations = await tx.query<{ invoice_id: string; amount_minor: string; direction: string; number: string | null }>(
    `select a.invoice_id, a.amount_minor::text, a.direction, i.number
       from payment_allocations a
       join invoices i on i.business_id = a.business_id and i.id = a.invoice_id
      where a.business_id = $1 and a.payment_id = $2
      order by a.created_at asc`,
    [context.businessId, paymentId],
  );
  const applied = allocations
    .filter((row) => row.direction === "apply")
    .reduce((sum, row) => sum + BigInt(row.amount_minor), 0n);

  return {
    id: payment.id,
    amountMinor: String(payment.amount_minor),
    currency: payment.currency,
    paidOn: isoDate(payment.paid_on),
    reference: payment.reference,
    notes: payment.notes,
    methodId: payment.method_id,
    methodName: payment.method_name,
    customerId: payment.customer_id,
    unappliedMinor: (BigInt(payment.amount_minor) - applied).toString(),
    reversesPaymentId: payment.reverses_payment_id,
    reversedByPaymentId: payment.reversed_by,
    allocations: allocations.map((row) => ({
      invoiceId: row.invoice_id,
      invoiceNumber: row.number,
      amountMinor: String(row.amount_minor),
      direction: row.direction,
    })),
  };
}

export async function getPayment(db: Db, context: PermissionContext, paymentId: string): Promise<PaymentDetail> {
  return withTenant(db, context, (tx) => getPaymentInTx(tx, context, paymentId));
}

/**
 * Reverse a payment with a new, linked payment record. History is never
 * deleted; the reversal names what it reverses and the invoice balances go
 * back up by the same amounts.
 */
export async function reversePayment(
  db: Db,
  context: PermissionContext,
  paymentId: string,
  options: { paidOn?: string; reason?: string; idempotencyKey?: string } = {},
): Promise<PaymentDetail> {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<PaymentRow & { method_name: string }>(
      `select p.*, m.name as method_name from payments p
         join payment_methods m on m.business_id = p.business_id and m.id = p.method_id
        where p.business_id = $1 and p.id = $2 for update`,
      [context.businessId, paymentId],
    );
    const original = rows[0];
    if (!original) throw new NotFoundError("Payment not found");
    if (original.reverses_payment_id !== null) throw new ConflictError("This record is already a reversal");

    const existing = await tx.query<{ id: string }>(
      `select id from payments where business_id = $1 and reverses_payment_id = $2`,
      [context.businessId, paymentId],
    );
    if (existing[0]) throw new ConflictError("That payment has already been reversed");

    const allocations = await tx.query<{ invoice_id: string; amount_minor: string }>(
      `select invoice_id, amount_minor::text from payment_allocations
        where business_id = $1 and payment_id = $2 and direction = 'apply'`,
      [context.businessId, paymentId],
    );
    const applied = allocations.reduce((sum, row) => sum + BigInt(row.amount_minor), 0n);
    const unapplied = BigInt(original.amount_minor) - applied;

    const business = await businessSettings(tx, context.businessId);
    const paidOn = options.paidOn ?? localToday(business.timezone);
    assertDate(paidOn, "Reversal date");

    const methods = await tx.query<{ account_id: string }>(
      `select account_id from payment_methods where business_id = $1 and id = $2`,
      [context.businessId, original.method_id],
    );
    const methodAccountId = methods[0]?.account_id;
    if (!methodAccountId) throw new ValidationError("The original payment method no longer exists");

    await lockInvoices(tx, context.businessId, allocations.map((row) => row.invoice_id));

    const inserted = await tx.query<{ id: string }>(
      `insert into payments
         (business_id, customer_id, method_id, amount_minor, currency, paid_on, reference, notes,
          reverses_payment_id, idempotency_key, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       returning id`,
      [
        context.businessId,
        original.customer_id,
        original.method_id,
        original.amount_minor,
        original.currency,
        paidOn,
        original.reference,
        options.reason?.trim() ?? `Reversal of ${original.reference || original.id.slice(0, 8)}`,
        paymentId,
        options.idempotencyKey?.trim() || null,
        context.userId,
      ],
    );
    const reversalId = inserted[0]?.id;
    if (!reversalId) throw new Error("Could not record the reversal");

    for (const row of allocations) {
      await tx.query(
        `insert into payment_allocations (business_id, payment_id, invoice_id, amount_minor, direction)
         values ($1, $2, $3, $4, 'reverse')`,
        [context.businessId, reversalId, row.invoice_id, row.amount_minor],
      );
    }
    for (const row of allocations) {
      await tx.query(
        `update invoices i
            set paid_minor = coalesce((select sum(case a.direction when 'apply' then a.amount_minor else -a.amount_minor end)
                                         from payment_allocations a
                                        where a.business_id = i.business_id and a.invoice_id = i.id), 0)
          where i.business_id = $1 and i.id = $2`,
        [context.businessId, row.invoice_id],
      );
    }

    const entryId = await postPaymentLines(tx, context, {
      entryDate: paidOn,
      memo: `Reversal of payment ${original.reference || paymentId.slice(0, 8)}`,
      amountMinor: BigInt(original.amount_minor),
      methodAccountId,
      appliedMinor: applied,
      unappliedMinor: unapplied,
      idempotencyKey: `payment:${reversalId}:post`,
      paymentId: reversalId,
      reverse: true,
    });
    await tx.query(`update payments set journal_entry_id = $3 where business_id = $1 and id = $2`, [
      context.businessId,
      reversalId,
      entryId,
    ]);

    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "payment.reverse",
      entity: "payment",
      entityId: reversalId,
      before: { reversesPaymentId: paymentId },
      after: { amountMinor: original.amount_minor },
    });

    return getPaymentInTx(tx, context, reversalId);
  });
}

/** Methods the owner can pick, with the account each one posts to. */
export async function listPaymentMethods(db: Db, context: PermissionContext) {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ id: string; name: string; kind: string; account_id: string; account_name: string; active: boolean }>(
      `select m.id, m.name, m.kind, m.account_id, a.name as account_name, m.active
         from payment_methods m
         join accounts a on a.business_id = m.business_id and a.id = m.account_id
        where m.business_id = $1
        order by m.sort asc, m.name asc`,
      [context.businessId],
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      kind: row.kind,
      accountId: row.account_id,
      accountName: row.account_name,
      active: row.active,
    }));
  });
}

export async function listPayments(db: Db, context: PermissionContext, limit = 50) {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<PaymentRow & { method_name: string }>(
      `select p.*, m.name as method_name from payments p
         join payment_methods m on m.business_id = p.business_id and m.id = p.method_id
        where p.business_id = $1
        order by p.paid_on desc, p.created_at desc
        limit $2`,
      [context.businessId, Math.min(Math.max(limit, 1), 200)],
    );
    return rows.map((row) => ({
      id: row.id,
      amountMinor: String(row.amount_minor),
      currency: row.currency,
      paidOn: isoDate(row.paid_on),
      reference: row.reference,
      methodName: row.method_name,
      reversesPaymentId: row.reverses_payment_id,
    }));
  });
}

export function allocationAmount(value: unknown, field: string): bigint {
  return minorFrom(value, field);
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505";
}
