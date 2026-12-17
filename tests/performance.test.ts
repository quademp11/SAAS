import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { localDateIn } from "../src/domain/report-period";
import { accountBalancesReport } from "../src/server/reports/account-balances";
import { dashboardReport } from "../src/server/reports/dashboard";
import { expenseSummaryReport } from "../src/server/reports/expense-summary";
import { profitLossReport } from "../src/server/reports/profit-loss";
import { receivablesAgeingReport } from "../src/server/reports/receivables-ageing";
import { runReport } from "../src/server/reports/runner";
import { salesSummaryReport } from "../src/server/reports/sales-summary";
import { taxSummaryReport } from "../src/server/reports/tax-summary";
import { freshDatabase, realPostgres } from "./support/db";
import { ownerWithBusiness } from "./support/fixtures";
import { withTenant, type Db } from "../src/server/db";
import type { PermissionContext } from "../src/server/rbac";

setDefaultTimeout(300_000);

describe.skipIf(!realPostgres)("performance on large data", () => {
  test("reports stay under the budget", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Perf Co", "AED");
    const ctx = owner.ctx;
    const businessId = owner.businessId;

    await withTenant(db, ctx, (tx) =>
      tx.query(`update businesses set timezone = 'Asia/Dubai' where id = $1`, [businessId]),
    );

    const customerRows = await withTenant(db, ctx, (tx) =>
      tx.query<{ id: string }>(
        `insert into customers (business_id, name, phone, email) values ($1, 'Perf Customer', '', '') returning id`,
        [businessId],
      ),
    );
    const customerId = customerRows[0]!.id;

    const accountRows = await withTenant(db, ctx, (tx) =>
      tx.query<{ code: string; id: string }>(
        `select code, id::text as id from accounts where business_id = $1`,
        [businessId],
      ),
    );
    const accountByCode = new Map(accountRows.map((row) => [row.code, row.id]));
    const cashAccountId = accountByCode.get("1000")!;
    const revenueAccountId = accountByCode.get("4000")!;
    const categoryRows = await withTenant(db, ctx, (tx) =>
      tx.query<{ id: string }>(
        `insert into expense_categories (business_id, name, account_id)
         values ($1, 'Perf Category', (select id from accounts where business_id = $1 and code = '6000'))
         on conflict do nothing
         returning id`,
        [businessId],
      ),
    );
    let categoryId = categoryRows[0]?.id;
    if (!categoryId) {
      const existing = await withTenant(db, ctx, (tx) =>
        tx.query<{ id: string }>(`select id::text as id from expense_categories where business_id = $1 limit 1`, [businessId]),
      );
      categoryId = existing[0]!.id;
    }

    // 10,000 invoices.
    await withTenant(db, ctx, (tx) =>
      tx.query(
        `insert into invoices (business_id, customer_id, number, series, issue_date, due_date,
                               subtotal_minor, discount_minor, net_minor, tax_minor, total_minor,
                               currency, customer_name, finalized_at)
         select $1::uuid, $2::uuid, 'INV-' || g, 'INV',
                (date '2026-01-01' + (g % 365)),
                (date '2026-01-01' + (g % 365) + 30),
                10000, 0, 10000, 500, 10500, 'AED', 'Perf Customer', null
           from generate_series(1, 10000) g`,
        [businessId, customerId],
      ),
    );
    await withTenant(db, ctx, (tx) =>
      tx.query(
        `insert into invoice_lines (business_id, invoice_id, description, quantity, unit_price_minor,
                                    net_minor, tax_rate_bp, tax_minor, line_total_minor, position)
         select i.business_id, i.id, 'Line', 1, 10000, 10000, 500, 500, 10500, 0
           from invoices i where i.business_id = $1`,
        [businessId],
      ),
    );
    await withTenant(db, ctx, (tx) =>
      tx.query(`update invoices set finalized_at = now() where business_id = $1 and finalized_at is null`, [businessId]),
    );

    // 20,000 expenses.
    await withTenant(db, ctx, (tx) =>
      tx.query(
        `insert into expenses (business_id, spent_on, category_id, payee, description, amount_minor,
                               tax_rate_bp, tax_minor, net_minor, tax_recoverable, account_id,
                               status, created_by_user_id)
         select $1::uuid, (date '2026-01-01' + (g % 365)), $2::uuid, 'Payee', 'Expense',
                10000, 0, 0, 10000, true, $3::uuid, 'posted', $4::uuid
           from generate_series(1, 20000) g`,
        [businessId, categoryId, cashAccountId, ctx.userId],
      ),
    );

    // 50,000 ledger rows (25,000 balanced entries).
    await withTenant(db, ctx, async (tx) => {
      await tx.query(
        `insert into journal_entries (business_id, entry_no, entry_date, memo, source_type, posted_by)
         select $1::uuid, g, (date '2026-01-01' + (g % 365)), 'Perf', 'perf', $2::uuid
           from generate_series(1, 25000) g`,
        [businessId, ctx.userId],
      );
      await tx.query(
        `insert into journal_lines (business_id, entry_id, account_id, debit_minor, credit_minor, currency)
         select je.business_id, je.id, $2::uuid, 10000, 0, 'AED'
           from journal_entries je where je.business_id = $1 and je.source_type = 'perf'
         union all
         select je.business_id, je.id, $3::uuid, 0, 10000, 'AED'
           from journal_entries je where je.business_id = $1 and je.source_type = 'perf'`,
        [businessId, cashAccountId, revenueAccountId],
      );
    });

    const now = new Date("2026-06-15T10:00:00Z");
    const budget = 1000;

    async function timed(label: string, fn: () => Promise<unknown>) {
      const start = performance.now();
      await fn();
      const ms = performance.now() - start;
      console.log(`perf ${label}: ${ms.toFixed(1)}ms`);
      expect(ms).toBeLessThan(budget);
    }

    await timed("sales_summary", () =>
      runReport(db, ctx, salesSummaryReport, { preset: "custom", from: "2026-01-01", to: "2026-12-31", now }),
    );
    await timed("expense_summary", () =>
      runReport(db, ctx, expenseSummaryReport, { preset: "custom", from: "2026-01-01", to: "2026-12-31", now }),
    );
    await timed("profit_loss", () =>
      runReport(db, ctx, profitLossReport, { preset: "custom", from: "2026-01-01", to: "2026-12-31", now }),
    );
    await timed("tax_summary", () =>
      runReport(db, ctx, taxSummaryReport, { preset: "custom", from: "2026-01-01", to: "2026-12-31", now }),
    );
    await timed("account_balances", () =>
      runReport(db, ctx, accountBalancesReport, { preset: "custom", from: "2026-01-01", to: "2026-12-31", now }),
    );
    await timed("receivables_ageing", () =>
      runReport(db, ctx, receivablesAgeingReport, { preset: "custom", from: "2026-01-01", to: "2026-12-31", now }),
    );
    await timed("dashboard", () => dashboardReport(db, ctx, now));
  });
});