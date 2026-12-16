/**
 * The dashboard, built only from the report functions.
 *
 * Every number comes from `runReport` on the same report definitions the
 * report screens use: sales summary for today and this month, receivables
 * ageing for what customers owe, account balances for cash and bank, expense
 * summary for this month's expenses, and overdue invoices for late documents.
 * If a figure on the dashboard is wrong, the matching report is wrong too.
 *
 * A member without `ledger.read` (a sales or viewer role) sees sales,
 * receivables and overdue invoices; cash, expenses and recurring warnings are
 * hidden behind `financeVisible`.
 */

import { formatMoney, parseMoney } from "@/domain/money";
import { can, type PermissionContext } from "../rbac";
import { withTenant, type Db, type Tx } from "../db";
import { overdueInvoicesReport } from "./overdue-invoices";
import { accountBalancesReport } from "./account-balances";
import { expenseSummaryReport } from "./expense-summary";
import { receivablesAgeingReport } from "./receivables-ageing";
import { runReport, type ReportResult } from "./runner";
import { salesSummaryReport } from "./sales-summary";

export type DashboardAccount = {
  code: string;
  name: string;
  balanceMinor: string;
  balanceLabel: string;
};

export type DashboardData = {
  businessName: string;
  currency: string;
  timezone: string;
  today: string;
  generatedAt: string;
  /** True when the caller has `ledger.read` and finance cards are shown. */
  financeVisible: boolean;
  /** True when the business has no sales, receivables, expenses or cash movement. */
  empty: boolean;
  salesToday: {
    invoices: number;
    netAfterCreditsMinor: string;
    netAfterCreditsLabel: string;
    from: string;
    to: string;
  };
  salesThisMonth: {
    invoices: number;
    netAfterCreditsMinor: string;
    netAfterCreditsLabel: string;
    from: string;
    to: string;
  };
  receivables: {
    totalMinor: string;
    totalLabel: string;
    overdueMinor: string;
    overdueLabel: string;
  };
  cashAndBank: {
    totalMinor: string;
    totalLabel: string;
    accounts: DashboardAccount[];
  } | null;
  expensesThisMonth: {
    totalMinor: string;
    totalLabel: string;
    from: string;
    to: string;
  } | null;
  overdueInvoices: {
    count: number;
    totalMinor: string;
    totalLabel: string;
  };
  jobStatus: {
    failed: number;
    due: number;
    message: string;
  } | null;
  restrictedNote: string | null;
};

function cellIndex(result: ReportResult, key: string): number {
  return result.columns.findIndex((column) => column.key === key);
}

function totalMoney(result: ReportResult, key: string): bigint {
  const index = cellIndex(result, key);
  const cell = index >= 0 ? result.totals[index] : undefined;
  if (!cell || cell.text.trim() === "") return 0n;
  return parseMoney(cell.text, result.currency);
}

function numberTotal(result: ReportResult, key: string): number {
  const index = cellIndex(result, key);
  const cell = index >= 0 ? result.totals[index] : undefined;
  if (!cell || cell.text.trim() === "") return 0;
  return Number(cell.text.replace(/,/g, ""));
}

type TemplateWarningRow = {
  id: string;
  payee: string;
  next_run_on: string;
  last_error: string;
  failure_count: number;
};

async function jobStatusInTx(tx: Tx, businessId: string, today: string): Promise<DashboardData["jobStatus"]> {
  const rows = await tx.query<TemplateWarningRow>(
    `select id::text as id, payee, to_char(next_run_on, 'YYYY-MM-DD') as next_run_on,
            last_error, failure_count
       from expense_templates
      where business_id = $1 and active
        and (failure_count > 0 or last_error <> '' or next_run_on <= $2::date)
      order by next_run_on asc`,
    [businessId, today],
  );
  const failed = rows.filter((row) => row.failure_count > 0 || row.last_error.trim() !== "").length;
  const due = rows.filter((row) => row.next_run_on <= today).length;
  let message = "";
  if (failed > 0 && due > 0) {
    message = `${failed} recurring expense ${failed === 1 ? "template" : "templates"} failed, and ${due} ${due === 1 ? "is" : "are"} due to run.`;
  } else if (failed > 0) {
    message = `${failed} recurring expense ${failed === 1 ? "template" : "templates"} failed to run.`;
  } else if (due > 0) {
    message = `${due} recurring expense ${due === 1 ? "template is" : "templates are"} due to run.`;
  } else {
    message = "Recurring expenses are up to date.";
  }
  return { failed, due, message };
}

export async function dashboardReport(
  db: Db,
  context: PermissionContext,
  now: Date = new Date(),
): Promise<DashboardData> {
  const financeVisible = can(context.role, "ledger.read");

  // The first report resolves the business time zone and today's local date.
  const todayResult = await runReport(db, context, salesSummaryReport, { preset: "today", now });
  const today = todayResult.period.today;
  const monthResult = await runReport(db, context, salesSummaryReport, { preset: "this_month", now });
  const ageing = await runReport(db, context, receivablesAgeingReport, {
    preset: "custom",
    from: today,
    to: today,
    now,
  });
  const overdue = await runReport(db, context, overdueInvoicesReport, {
    preset: "custom",
    from: today,
    to: today,
    now,
  });

  const currency = todayResult.currency;
  const todayMinor = totalMoney(todayResult, "netAfterCredits");
  const monthMinor = totalMoney(monthResult, "netAfterCredits");
  const receivablesMinor = totalMoney(ageing, "total");
  const overdueAgeingMinor =
    totalMoney(ageing, "days1to30") +
    totalMoney(ageing, "days31to60") +
    totalMoney(ageing, "days61to90") +
    totalMoney(ageing, "over90");
  const overdueRows = overdue.rows.length;
  const overdueMinor = totalMoney(overdue, "open");

  let cashAndBank: DashboardData["cashAndBank"] = null;
  let expensesThisMonth: DashboardData["expensesThisMonth"] = null;
  let jobStatus: DashboardData["jobStatus"] = null;

  if (financeVisible) {
    const balances = await runReport(db, context, accountBalancesReport, {
      preset: "custom",
      from: monthResult.period.from,
      to: today,
      filters: { side: "balance_sheet" },
      now,
    });
    const codeIndex = cellIndex(balances, "code");
    const nameIndex = cellIndex(balances, "account");
    const balanceIndex = cellIndex(balances, "balance");
    const accounts: DashboardAccount[] = [];
    let cashTotal = 0n;
    for (const row of balances.rows) {
      const code = row[codeIndex]?.text ?? "";
      if (code !== "1000" && code !== "1010" && code !== "1020") continue;
      const cell = row[balanceIndex];
      if (!cell || cell.text.trim() === "") continue;
      const minor = parseMoney(cell.text, currency);
      if (minor === 0n) continue;
      cashTotal += minor;
      accounts.push({
        code,
        name: row[nameIndex]?.text ?? "",
        balanceMinor: minor.toString(),
        balanceLabel: formatMoney(minor, currency),
      });
    }
    cashAndBank = {
      totalMinor: cashTotal.toString(),
      totalLabel: formatMoney(cashTotal, currency),
      accounts,
    };

    const expenses = await runReport(db, context, expenseSummaryReport, { preset: "this_month", now });
    const expensesMinor = totalMoney(expenses, "total");
    expensesThisMonth = {
      totalMinor: expensesMinor.toString(),
      totalLabel: formatMoney(expensesMinor, currency),
      from: expenses.period.from,
      to: expenses.period.to,
    };

    jobStatus = await withTenant(db, context, (tx) => jobStatusInTx(tx, context.businessId, today));
  }

  const invoicesThisMonth = numberTotal(monthResult, "invoices");
  const invoicesToday = numberTotal(todayResult, "invoices");
  const empty =
    invoicesThisMonth === 0 &&
    invoicesToday === 0 &&
    receivablesMinor === 0n &&
    overdueRows === 0 &&
    overdueMinor === 0n &&
    (cashAndBank === null || (cashAndBank.totalMinor === "0" && cashAndBank.accounts.length === 0)) &&
    (expensesThisMonth === null || expensesThisMonth.totalMinor === "0") &&
    (jobStatus === null || (jobStatus.failed === 0 && jobStatus.due === 0));

  return {
    businessName: todayResult.businessName,
    currency,
    timezone: todayResult.timezone,
    today,
    generatedAt: now.toISOString(),
    financeVisible,
    empty,
    salesToday: {
      invoices: invoicesToday,
      netAfterCreditsMinor: todayMinor.toString(),
      netAfterCreditsLabel: formatMoney(todayMinor, currency),
      from: todayResult.period.from,
      to: todayResult.period.to,
    },
    salesThisMonth: {
      invoices: invoicesThisMonth,
      netAfterCreditsMinor: monthMinor.toString(),
      netAfterCreditsLabel: formatMoney(monthMinor, currency),
      from: monthResult.period.from,
      to: monthResult.period.to,
    },
    receivables: {
      totalMinor: receivablesMinor.toString(),
      totalLabel: formatMoney(receivablesMinor, currency),
      overdueMinor: overdueAgeingMinor.toString(),
      overdueLabel: formatMoney(overdueAgeingMinor, currency),
    },
    cashAndBank,
    expensesThisMonth,
    overdueInvoices: {
      count: overdueRows,
      totalMinor: overdueMinor.toString(),
      totalLabel: formatMoney(overdueMinor, currency),
    },
    jobStatus,
    restrictedNote: financeVisible
      ? null
      : "Cash, expenses and recurring warnings need finance access (ledger.read).",
  };
}
