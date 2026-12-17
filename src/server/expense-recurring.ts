/**
 * Recurring expense templates and the cron worker that runs them.
 *
 * A template says "this expense, every month". The worker creates one expense
 * per period, then moves the next run date forward. The period is part of a
 * unique index on the expense table, so a retry, a double click or two cron
 * calls at once cannot create a second expense for the same period.
 *
 * A failure leaves the next run date unchanged and records the message in
 * `last_error`, so the failure is visible and the next attempt retries it.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { recordAudit } from "./audit";
import { withTenant, type Db, type Tx } from "./db";
import { ForbiddenError, ConflictError, NotFoundError, ValidationError } from "./errors";
import { assertDate, businessSettings, localToday } from "./invoices";
import { createExpenseInTx, taxSplit } from "./expenses";
import type { PermissionContext } from "./rbac";

export type Frequency = "daily" | "weekly" | "monthly" | "yearly";

export const FREQUENCIES: readonly Frequency[] = ["daily", "weekly", "monthly", "yearly"];

function dayParts(date: string): { year: number; month: number; day: number } {
  const [year, month, day] = date.split("-").map(Number);
  return { year: year!, month: month!, day: day! };
}

function render(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The next run date after `date`. Pure, so the rule is easy to test. */
export function nextOccurrence(date: string, frequency: Frequency): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ValidationError("The run date must be a calendar date");
  const { year, month, day } = dayParts(date);
  const at = new Date(Date.UTC(year, month - 1, day));

  if (frequency === "daily") at.setUTCDate(at.getUTCDate() + 1);
  else if (frequency === "weekly") at.setUTCDate(at.getUTCDate() + 7);
  else if (frequency === "monthly" || frequency === "yearly") {
    const months = frequency === "monthly" ? 1 : 12;
    const targetMonthIndex = month - 1 + months;
    const targetYear = year + Math.floor(targetMonthIndex / 12);
    const targetMonth = (targetMonthIndex % 12) + 1;
    const targetDay = Math.min(day, daysInMonth(targetYear, targetMonth));
    return render(targetYear, targetMonth, targetDay);
  } else {
    throw new ValidationError("Choose a frequency");
  }

  return at.toISOString().slice(0, 10);
}

export type TemplateInput = {
  categoryId: string;
  amountMinor: bigint;
  frequency: Frequency;
  accountId?: string;
  taxRateBp?: number;
  taxRecoverable?: boolean;
  payee?: string;
  description?: string;
  reference?: string;
  notes?: string;
  startsOn?: string;
};

export type ExpenseTemplate = {
  id: string;
  categoryId: string;
  categoryName: string;
  accountId: string;
  accountName: string;
  amountMinor: string;
  taxRateBp: number;
  taxRecoverable: boolean;
  payee: string;
  description: string;
  reference: string;
  notes: string;
  frequency: Frequency;
  startsOn: string;
  nextRunOn: string;
  lastRunOn: string | null;
  active: boolean;
  lastError: string;
  failureCount: number;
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

type TemplateRow = {
  id: string;
    category_id: string;
    category_name: string;
    account_id: string;
    account_name: string;
    amount_minor: string;
    tax_rate_bp: number;
    tax_recoverable: boolean;
    payee: string;
    description: string;
    reference: string;
    notes: string;
    frequency: Frequency;
    starts_on: string | Date;
    next_run_on: string | Date;
    last_run_on: string | Date | null;
    active: boolean;
  last_error: string;
  failure_count: number;
};

async function toTemplate(tx: Tx, businessId: string, id: string): Promise<ExpenseTemplate> {
  const rows = await tx.query<TemplateRow>(
    `select t.*, c.name as category_name, a.name as account_name
       from expense_templates t
       join expense_categories c on c.business_id = t.business_id and c.id = t.category_id
       join accounts a on a.business_id = t.business_id and a.id = t.account_id
      where t.business_id = $1 and t.id = $2`,
    [businessId, id],
  );
  const row = rows[0];
  if (!row) throw new NotFoundError("Template not found");
  return {
    id: row.id,
    categoryId: row.category_id,
    categoryName: row.category_name,
    accountId: row.account_id,
    accountName: row.account_name,
    amountMinor: String(row.amount_minor),
    taxRateBp: Number(row.tax_rate_bp),
    taxRecoverable: Boolean(row.tax_recoverable),
    payee: String(row.payee),
    description: String(row.description),
    reference: String(row.reference),
    notes: String(row.notes),
    frequency: row.frequency,
    startsOn: isoDate(row.starts_on),
    nextRunOn: isoDate(row.next_run_on),
    lastRunOn: row.last_run_on === null ? null : isoDate(row.last_run_on),
    active: Boolean(row.active),
    lastError: String(row.last_error),
    failureCount: Number(row.failure_count),
  };
}

export async function listTemplates(db: Db, context: PermissionContext): Promise<ExpenseTemplate[]> {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ id: string }>(
      `select id from expense_templates where business_id = $1 order by active desc, next_run_on asc`,
      [context.businessId],
    );
    const templates: ExpenseTemplate[] = [];
    for (const row of rows) templates.push(await toTemplate(tx, context.businessId, row.id));
    return templates;
  });
}

export async function createTemplate(
  db: Db,
  context: PermissionContext,
  input: TemplateInput,
): Promise<ExpenseTemplate> {
  if (input.amountMinor <= 0n) throw new ValidationError("A template must be more than zero");
  if (!FREQUENCIES.includes(input.frequency)) throw new ValidationError("Choose a frequency");
  taxSplit(input.amountMinor, input.taxRateBp ?? 0);

  return withTenant(db, context, async (tx) => {
    const business = await businessSettings(tx, context.businessId);
    const startsOn = input.startsOn ?? localToday(business.timezone);
    assertDate(startsOn, "Start date");

    const categories = await tx.query<{ id: string }>(
      `select id from expense_categories where business_id = $1 and id = $2 and not archived`,
      [context.businessId, input.categoryId],
    );
    if (!categories[0]) throw new ValidationError("Choose an expense category");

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
    if (!accountId) throw new ValidationError("Choose the account the money leaves");

    const inserted = await tx.query<{ id: string }>(
      `insert into expense_templates
         (business_id, category_id, payee, description, reference, notes, amount_minor, tax_rate_bp,
          tax_recoverable, account_id, frequency, starts_on, next_run_on, created_by_user_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12,$13)
       returning id`,
      [
        context.businessId,
        input.categoryId,
        input.payee?.trim() ?? "",
        input.description?.trim() ?? "",
        input.reference?.trim() ?? "",
        input.notes?.trim() ?? "",
        input.amountMinor.toString(),
        input.taxRateBp ?? 0,
        input.taxRecoverable ?? true,
        accountId,
        input.frequency,
        startsOn,
        context.userId,
      ],
    );
    const id = inserted[0]?.id;
    if (!id) throw new Error("Could not create the template");

    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "expense_template.create",
      entity: "expense_template",
      entityId: id,
      after: { amountMinor: input.amountMinor.toString(), frequency: input.frequency, startsOn },
    });
    return toTemplate(tx, context.businessId, id);
  });
}

export type RunResult = { created: number; skipped: number; failed: number; errors: string[] };

/**
 * Run every due template for one business. Called by the cron route, not by a
 * user, so it builds a context from the template's creator for the audit trail.
 */
export async function runDueTemplates(db: Db, businessId: string, asOf?: string): Promise<RunResult> {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('app.business_id', $1, true)", [businessId]);
    const business = await businessSettings(tx, businessId);
    const today = asOf ?? localToday(business.timezone);
    assertDate(today, "Run date");

    const due = await tx.query<{
      id: string;
      next_run_on: string | Date;
      created_by_user_id: string;
      category_id: string;
      account_id: string;
      amount_minor: string;
      tax_rate_bp: number;
      tax_recoverable: boolean;
      payee: string;
      description: string;
      reference: string;
      notes: string;
      frequency: Frequency;
    }>(
      `select id, next_run_on, created_by_user_id, category_id, account_id, amount_minor::text,
              tax_rate_bp, tax_recoverable, payee, description, reference, notes, frequency
         from expense_templates
        where business_id = $1 and active and next_run_on <= $2::date
        order by next_run_on asc
        limit 50`,
      [businessId, today],
    );

    const result: RunResult = { created: 0, skipped: 0, failed: 0, errors: [] };
    for (const template of due) {
      const period = isoDate(template.next_run_on);
      const context: PermissionContext = {
        userId: template.created_by_user_id,
        businessId,
        role: "owner",
      };
      try {
        await createExpenseInTx(
          tx,
          context,
          {
            categoryId: template.category_id,
            amountMinor: BigInt(template.amount_minor),
            spentOn: period,
            taxRateBp: Number(template.tax_rate_bp),
            taxRecoverable: template.tax_recoverable,
            payee: template.payee,
            description: template.description,
            reference: template.reference,
            notes: template.notes,
            accountId: template.account_id,
            idempotencyKey: `expense-recurring:${template.id}:${period}`,
          },
          { recurringTemplateId: template.id, periodKey: period },
        );
        result.created += 1;
        await tx.query(
          `update expense_templates set next_run_on = $3, last_run_on = $2,
                  last_error = '', failure_count = 0
            where business_id = $1 and id = $4`,
          [businessId, period, nextOccurrence(period, template.frequency), template.id],
        );
      } catch (error) {
        if (isUniqueViolation(error)) {
          // This period already has its expense: move on, not a failure.
          result.skipped += 1;
          await tx.query(
            `update expense_templates set next_run_on = $3, last_run_on = $2
              where business_id = $1 and id = $4`,
            [businessId, period, nextOccurrence(period, template.frequency), template.id],
          );
          continue;
        }
        result.failed += 1;
        const message = (error instanceof Error ? error.message : String(error)).slice(0, 300);
        result.errors.push(`${template.id}: ${message}`);
        await tx.query(
          `update expense_templates set last_error = $3, failure_count = failure_count + 1
            where business_id = $1 and id = $2`,
          [businessId, template.id, message],
        );
      }
    }
    return result;
  });
}

export const EXPENSE_CRON_HEADER = "x-expense-cron-secret";

function sameSecret(provided: string, expected: string): boolean {
  const left = createHash("sha256").update(provided).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}

/** Refuse the call unless the header matches the configured secret. */
export function assertExpenseCronSecret(
  provided: string | null,
  expected: string | undefined = process.env.EXPENSE_CRON_SECRET ?? process.env.EMAIL_CRON_SECRET,
): void {
  if (!expected?.trim()) throw new ForbiddenError("The expense worker is not configured");
  if (!provided || !sameSecret(provided, expected)) {
    throw new ForbiddenError("The expense worker refused this request");
  }
}

export async function setTemplateActive(
  db: Db,
  context: PermissionContext,
  templateId: string,
  active: boolean,
): Promise<ExpenseTemplate> {
  return withTenant(db, context, async (tx) => {
    const updated = await tx.query<{ id: string }>(
      `update expense_templates set active = $3 where business_id = $1 and id = $2 returning id`,
      [context.businessId, templateId, active],
    );
    if (!updated[0]) throw new NotFoundError("Template not found");
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "expense_template.active",
      entity: "expense_template",
      entityId: templateId,
      after: { active },
    });
    return toTemplate(tx, context.businessId, templateId);
  });
}

export async function assertTemplateExists(
  db: Db,
  context: PermissionContext,
  templateId: string,
): Promise<void> {
  const found = await withTenant(db, context, async (tx) =>
    tx.query<{ id: string }>(`select id from expense_templates where business_id = $1 and id = $2`, [
      context.businessId,
      templateId,
    ]),
  );
  if (!found[0]) throw new ConflictError("Template not found");
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505";
}
