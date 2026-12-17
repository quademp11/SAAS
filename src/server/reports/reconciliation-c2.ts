/**
 * C2 report reconciliations. Each one reads the report through the one runner
 * and compares it with the source documents or the ledger. `assert*` throws
 * with every difference named, so a test fails the build on a mismatch.
 */

import { inflateSync } from "node:zlib";
import * as XLSX from "xlsx";
import { parseMoney } from "@/domain/money";
import { withTenant, type Db } from "../db";
import type { PermissionContext } from "../rbac";
import { exportReport, reportHeaderRow, reportTotalsRow } from "../report-export";
import type { ReportDefinition, ReportRow } from "./definition";
import { accountBalancesReport } from "./account-balances";
import { dashboardReport } from "./dashboard";
import { expenseSummaryReport } from "./expense-summary";
import { overdueInvoicesReport } from "./overdue-invoices";
import { profitLossReport } from "./profit-loss";
import { receivablesAgeingReport } from "./receivables-ageing";
import { runReport, type ReportResult, type RunReportOptions } from "./runner";
import { salesSummaryReport } from "./sales-summary";
import { taxSummaryReport } from "./tax-summary";

function amountOfRow(result: ReportResult, label: string, columnKey = "amount"): bigint {
  const valueIndex = result.columns.findIndex((column) => column.key === columnKey);
  const row = result.rows.find((cells) => cells[0]?.text === label);
  if (!row || valueIndex < 0) return 0n;
  const text = row[valueIndex]?.text ?? "";
  if (text.trim() === "") return 0n;
  return parseMoney(text, result.currency);
}

export type ProfitLossReconciliation = {
  from: string;
  to: string;
  reportRevenueMinor: string;
  journalRevenueMinor: string;
  reportCostMinor: string;
  journalCostMinor: string;
  reportExpensesMinor: string;
  journalExpensesMinor: string;
  reportNetProfitMinor: string;
  expectedNetProfitMinor: string;
  problems: string[];
};

/**
 * The profit and loss report must equal the journal: revenue accounts, cost of
 * goods account 5000, and all other expense accounts for the period. Net profit
 * must equal revenue minus cost minus expenses.
 */
export async function reconcileProfitLoss(
  db: Db,
  context: PermissionContext,
  options: RunReportOptions,
): Promise<ProfitLossReconciliation> {
  const report = await runReport(db, context, profitLossReport, options);
  const journal = await withTenant(db, context, (tx) =>
    tx.query<{ revenue: string; cogs: string; expenses: string }>(
      `select
         coalesce(sum(case when a.type = 'revenue' then l.credit_minor - l.debit_minor else 0 end), 0)::text as revenue,
         coalesce(sum(case when a.type = 'expense' and a.code = '5000' then l.debit_minor - l.credit_minor else 0 end), 0)::text as cogs,
         coalesce(sum(case when a.type = 'expense' and a.code <> '5000' then l.debit_minor - l.credit_minor else 0 end), 0)::text as expenses
         from journal_lines l
         join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
         join accounts a on a.business_id = l.business_id and a.id = l.account_id
        where l.business_id = $1
          and e.entry_date >= $2::date and e.entry_date <= $3::date`,
      [context.businessId, report.period.from, report.period.to],
    ),
  );
  const row = journal[0]!;
  const journalRevenue = BigInt(row.revenue);
  const journalCogs = BigInt(row.cogs);
  const journalExpenses = BigInt(row.expenses);
  const reportRevenue = amountOfRow(report, "Revenue");
  const reportCogs = amountOfRow(report, "Cost of goods sold");
  const reportExpenses = amountOfRow(report, "Total expenses");
  const reportNet = amountOfRow(report, "Net profit");
  const expectedNet = reportRevenue - reportCogs - reportExpenses;

  const problems: string[] = [];
  if (reportRevenue !== journalRevenue) {
    problems.push(`Revenue ${reportRevenue} does not equal journal revenue ${journalRevenue}`);
  }
  if (reportCogs !== journalCogs) {
    problems.push(`Cost of goods ${reportCogs} does not equal journal cost of goods ${journalCogs}`);
  }
  if (reportExpenses !== journalExpenses) {
    problems.push(`Total expenses ${reportExpenses} does not equal journal expenses ${journalExpenses}`);
  }
  if (reportNet !== expectedNet) {
    problems.push(`Net profit ${reportNet} does not equal revenue minus cost minus expenses ${expectedNet}`);
  }

  return {
    from: report.period.from,
    to: report.period.to,
    reportRevenueMinor: reportRevenue.toString(),
    journalRevenueMinor: journalRevenue.toString(),
    reportCostMinor: reportCogs.toString(),
    journalCostMinor: journalCogs.toString(),
    reportExpensesMinor: reportExpenses.toString(),
    journalExpensesMinor: journalExpenses.toString(),
    reportNetProfitMinor: reportNet.toString(),
    expectedNetProfitMinor: expectedNet.toString(),
    problems,
  };
}

export async function assertProfitLossReconciles(
  db: Db,
  context: PermissionContext,
  options: RunReportOptions,
): Promise<ProfitLossReconciliation> {
  const reconciliation = await reconcileProfitLoss(db, context, options);
  if (reconciliation.problems.length > 0) {
    throw new Error(`Profit and loss does not reconcile: ${reconciliation.problems.join("; ")}`);
  }
  return reconciliation;
}

export type TaxSummaryReconciliation = {
  from: string;
  to: string;
  reportOutputMinor: string;
  journalOutputMinor: string;
  reportInputMinor: string;
  journalInputMinor: string;
  reportOtherMinor: string;
  journalOtherMinor: string;
  reportNetMinor: string;
  journalNetMinor: string;
  reportBalanceMinor: string;
  journalBalanceMinor: string;
  reportNonRecoverableMinor: string;
  journalNonRecoverableMinor: string;
  problems: string[];
};

/**
 * The tax summary must equal the tax account in the journal (output,
 * recoverable input, other movements, net movement and period-end balance) and
 * the non-recoverable tax must equal the non-recoverable tax on posted
 * expenses in the period.
 */
export async function reconcileTaxSummary(
  db: Db,
  context: PermissionContext,
  options: RunReportOptions,
): Promise<TaxSummaryReconciliation> {
  const report = await runReport(db, context, taxSummaryReport, options);
  const ledger = await withTenant(db, context, (tx) =>
    tx.query<{ output: string; input: string; other: string; net: string; balance: string; non_recoverable: string }>(
      `select
         coalesce((select sum(case when e.source_type in ('invoice', 'credit_note')
                                    then l.credit_minor - l.debit_minor else 0 end)
                     from journal_lines l
                     join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
                     join accounts a on a.business_id = l.business_id and a.id = l.account_id
                    where l.business_id = $1
                      and a.id = (select tax_account_id from businesses where id = $1)
                      and e.entry_date >= $2::date and e.entry_date <= $3::date), 0)::text as output,
         coalesce((select sum(case when e.source_type in ('expense', 'expense_reversal')
                                    then l.debit_minor - l.credit_minor else 0 end)
                     from journal_lines l
                     join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
                     join accounts a on a.business_id = l.business_id and a.id = l.account_id
                    where l.business_id = $1
                      and a.id = (select tax_account_id from businesses where id = $1)
                      and e.entry_date >= $2::date and e.entry_date <= $3::date), 0)::text as input,
         coalesce((select sum(case when e.source_type in ('invoice', 'credit_note', 'expense', 'expense_reversal')
                                    then 0 else l.credit_minor - l.debit_minor end)
                     from journal_lines l
                     join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
                     join accounts a on a.business_id = l.business_id and a.id = l.account_id
                    where l.business_id = $1
                      and a.id = (select tax_account_id from businesses where id = $1)
                      and e.entry_date >= $2::date and e.entry_date <= $3::date), 0)::text as other,
         coalesce((select sum(l.credit_minor - l.debit_minor)
                     from journal_lines l
                     join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
                     join accounts a on a.business_id = l.business_id and a.id = l.account_id
                    where l.business_id = $1
                      and a.id = (select tax_account_id from businesses where id = $1)
                      and e.entry_date >= $2::date and e.entry_date <= $3::date), 0)::text as net,
         coalesce((select sum(l.credit_minor - l.debit_minor)
                     from journal_lines l
                     join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
                     join accounts a on a.business_id = l.business_id and a.id = l.account_id
                    where l.business_id = $1
                      and a.id = (select tax_account_id from businesses where id = $1)
                      and e.entry_date <= $3::date), 0)::text as balance,
         coalesce((select sum(case when reverses_expense_id is null then 1 else -1 end * tax_minor)
                     from expenses
                    where business_id = $1 and status = 'posted' and not tax_recoverable
                      and spent_on >= $2::date and spent_on <= $3::date), 0)::text as non_recoverable`,
      [context.businessId, report.period.from, report.period.to],
    ),
  );
  const row = ledger[0]!;
  const journal = {
    output: BigInt(row.output),
    input: BigInt(row.input),
    other: BigInt(row.other),
    net: BigInt(row.net),
    balance: BigInt(row.balance),
    nonRecoverable: BigInt(row.non_recoverable),
  };
  const reported = {
    output: amountOfRow(report, "Output tax collected"),
    input: amountOfRow(report, "Recoverable input tax"),
    other: amountOfRow(report, "Other tax account movements"),
    net: amountOfRow(report, "Net tax payable for the period"),
    balance: amountOfRow(report, "Tax account balance at period end"),
    nonRecoverable: amountOfRow(report, "Non-recoverable tax (an expense)"),
  };
  const problems: string[] = [];
  if (reported.output !== journal.output) {
    problems.push(`Output tax ${reported.output} does not equal journal output tax ${journal.output}`);
  }
  if (reported.input !== journal.input) {
    problems.push(`Recoverable input tax ${reported.input} does not equal journal input tax ${journal.input}`);
  }
  if (reported.other !== journal.other) {
    problems.push(`Other tax movements ${reported.other} do not equal journal other movements ${journal.other}`);
  }
  if (reported.net !== journal.net) {
    problems.push(`Net tax payable ${reported.net} does not equal journal tax account movement ${journal.net}`);
  }
  if (reported.net !== reported.output - reported.input + reported.other) {
    problems.push(`Net tax payable ${reported.net} does not equal output minus input plus other`);
  }
  if (reported.balance !== journal.balance) {
    problems.push(`Tax account balance ${reported.balance} does not equal journal balance ${journal.balance}`);
  }
  if (reported.nonRecoverable !== journal.nonRecoverable) {
    problems.push(
      `Non-recoverable tax ${reported.nonRecoverable} does not equal non-recoverable expense tax ${journal.nonRecoverable}`,
    );
  }
  return {
    from: report.period.from,
    to: report.period.to,
    reportOutputMinor: reported.output.toString(),
    journalOutputMinor: journal.output.toString(),
    reportInputMinor: reported.input.toString(),
    journalInputMinor: journal.input.toString(),
    reportOtherMinor: reported.other.toString(),
    journalOtherMinor: journal.other.toString(),
    reportNetMinor: reported.net.toString(),
    journalNetMinor: journal.net.toString(),
    reportBalanceMinor: reported.balance.toString(),
    journalBalanceMinor: journal.balance.toString(),
    reportNonRecoverableMinor: reported.nonRecoverable.toString(),
    journalNonRecoverableMinor: journal.nonRecoverable.toString(),
    problems,
  };
}

export async function assertTaxSummaryReconciles(
  db: Db,
  context: PermissionContext,
  options: RunReportOptions,
): Promise<TaxSummaryReconciliation> {
  const reconciliation = await reconcileTaxSummary(db, context, options);
  if (reconciliation.problems.length > 0) {
    throw new Error(`Tax summary does not reconcile: ${reconciliation.problems.join("; ")}`);
  }
  return reconciliation;
}

export type AccountBalancesReconciliation = {
  asOf: string;
  accountsChecked: number;
  problems: string[];
};

/**
 * Every account row in the overview must equal the journal's movement for the
 * period and normal-side balance at period end. Accounts with zero movement and
 * zero balance are not shown in the report.
 */
export async function reconcileAccountBalances(
  db: Db,
  context: PermissionContext,
  options: RunReportOptions,
): Promise<AccountBalancesReconciliation> {
  const report = await runReport(db, context, accountBalancesReport, options);
  const journalRows = await withTenant(db, context, (tx) =>
    tx.query<{
      code: string;
      account_type: "asset" | "liability" | "equity" | "revenue" | "expense";
      movement_signed: string;
      closing_signed: string;
    }>(
      `select a.code, a.type as account_type,
              coalesce(sum(case when e.entry_date >= $2::date and e.entry_date <= $3::date
                                then l.debit_minor - l.credit_minor else 0 end), 0)::text as movement_signed,
              coalesce(sum(case when e.entry_date <= $3::date
                                then l.debit_minor - l.credit_minor else 0 end), 0)::text as closing_signed
         from accounts a
         left join journal_lines l on l.business_id = a.business_id and l.account_id = a.id
         left join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
        where a.business_id = $1
        group by a.code, a.type
        order by a.code asc`,
      [context.businessId, report.period.from, report.period.to],
    ),
  );
  const expected = new Map<string, { movement: bigint; balance: bigint }>();
  for (const row of journalRows) {
    const factor = row.account_type === "asset" || row.account_type === "expense" ? 1n : -1n;
    const movement = factor * BigInt(row.movement_signed);
    const balance = factor * BigInt(row.closing_signed);
    if (movement === 0n && balance === 0n) continue;
    expected.set(row.code, { movement, balance });
  }
  const codeIndex = report.columns.findIndex((column) => column.key === "code");
  const movementIndex = report.columns.findIndex((column) => column.key === "movement");
  const balanceIndex = report.columns.findIndex((column) => column.key === "balance");
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const cells of report.rows) {
    const code = cells[codeIndex]?.text ?? "";
    const movement = parseMoney(cells[movementIndex]?.text ?? "0", report.currency);
    const balance = parseMoney(cells[balanceIndex]?.text ?? "0", report.currency);
    seen.add(code);
    const want = expected.get(code);
    if (!want) {
      problems.push(`Account ${code} is in the report but has no journal balance`);
      continue;
    }
    if (movement !== want.movement) {
      problems.push(`Account ${code} movement ${movement} does not equal journal movement ${want.movement}`);
    }
    if (balance !== want.balance) {
      problems.push(`Account ${code} balance ${balance} does not equal journal balance ${want.balance}`);
    }
  }
  for (const code of expected.keys()) {
    if (!seen.has(code)) {
      problems.push(`Account ${code} has a journal balance but is missing from the report`);
    }
  }
  return { asOf: report.period.to, accountsChecked: expected.size, problems };
}

export async function assertAccountBalancesReconcile(
  db: Db,
  context: PermissionContext,
  options: RunReportOptions,
): Promise<AccountBalancesReconciliation> {
  const reconciliation = await reconcileAccountBalances(db, context, options);
  if (reconciliation.problems.length > 0) {
    throw new Error(`Account balances do not reconcile: ${reconciliation.problems.join("; ")}`);
  }
  return reconciliation;
}

export type TrialBalanceReconciliation = {
  asOf: string;
  debitMinor: string;
  creditMinor: string;
  differenceMinor: string;
  unbalancedEntries: number;
  problems: string[];
};

/** The trial balance as of the period end must sum to zero. */
export async function reconcileTrialBalance(
  db: Db,
  context: PermissionContext,
  options: RunReportOptions,
): Promise<TrialBalanceReconciliation> {
  const report = await runReport(db, context, accountBalancesReport, options);
  const asOf = report.period.to;
  const rows = await withTenant(db, context, (tx) =>
    tx.query<{ debits: string; credits: string; unbalanced: number }>(
      `select
         coalesce((select sum(l.debit_minor)
                     from journal_lines l
                     join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
                    where l.business_id = $1 and e.entry_date <= $2::date), 0)::text as debits,
         coalesce((select sum(l.credit_minor)
                     from journal_lines l
                     join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
                    where l.business_id = $1 and e.entry_date <= $2::date), 0)::text as credits,
         coalesce((select count(*)::int
                     from (select l.entry_id
                             from journal_lines l
                             join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
                            where l.business_id = $1 and e.entry_date <= $2::date
                            group by l.entry_id
                           having sum(l.debit_minor) <> sum(l.credit_minor)) unbalanced_entries), 0)::int as unbalanced`,
      [context.businessId, asOf],
    ),
  );
  const row = rows[0]!;
  const debits = BigInt(row.debits);
  const credits = BigInt(row.credits);
  const difference = debits - credits;
  const unbalanced = Number(row.unbalanced);
  const problems: string[] = [];
  if (debits !== credits) {
    problems.push(`Trial balance debits ${debits} do not equal credits ${credits} as of ${asOf}`);
  }
  if (unbalanced > 0) {
    problems.push(`${unbalanced} journal ${unbalanced === 1 ? "entry is" : "entries are"} not balanced as of ${asOf}`);
  }
  return {
    asOf,
    debitMinor: debits.toString(),
    creditMinor: credits.toString(),
    differenceMinor: difference.toString(),
    unbalancedEntries: unbalanced,
    problems,
  };
}

export async function assertTrialBalanceZero(
  db: Db,
  context: PermissionContext,
  options: RunReportOptions,
): Promise<TrialBalanceReconciliation> {
  const reconciliation = await reconcileTrialBalance(db, context, options);
  if (reconciliation.problems.length > 0) {
    throw new Error(`Trial balance does not sum to zero: ${reconciliation.problems.join("; ")}`);
  }
  return reconciliation;
}

export type DashboardReconciliation = {
  today: string;
  problems: string[];
};

/** Every dashboard number must equal the matching report at the same instant. */
export async function reconcileDashboard(
  db: Db,
  context: PermissionContext,
  now: Date = new Date(),
): Promise<DashboardReconciliation> {
  const dashboard = await dashboardReport(db, context, now);
  const today = dashboard.today;
  const todayReport = await runReport(db, context, salesSummaryReport, { preset: "today", now });
  const monthReport = await runReport(db, context, salesSummaryReport, { preset: "this_month", now });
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
  const totalText = (result: ReportResult, key: string) => {
    const index = result.columns.findIndex((column) => column.key === key);
    return result.totals[index]?.text ?? "";
  };
  const totalOf = (result: ReportResult, key: string) => {
    const text = totalText(result, key);
    return text.trim() === "" ? 0n : parseMoney(text, result.currency);
  };
  const totalCount = (result: ReportResult, key: string) => {
    const text = totalText(result, key);
    return text.trim() === "" ? 0 : Number(text.replace(/,/g, ""));
  };

  const problems: string[] = [];
  if (dashboard.today !== todayReport.period.today) {
    problems.push(`Dashboard today ${dashboard.today} does not equal the report today ${todayReport.period.today}`);
  }
  const expectMinor = (label: string, got: string, want: bigint) => {
    if (BigInt(got) !== want) problems.push(`${label} ${got} does not equal the report ${want}`);
  };
  const expectCount = (label: string, got: number, want: number) => {
    if (got !== want) problems.push(`${label} ${got} does not equal the report ${want}`);
  };

  expectCount("Today's invoice count", dashboard.salesToday.invoices, totalCount(todayReport, "invoices"));
  expectMinor("Today's sales", dashboard.salesToday.netAfterCreditsMinor, totalOf(todayReport, "netAfterCredits"));
  expectCount("This month's invoice count", dashboard.salesThisMonth.invoices, totalCount(monthReport, "invoices"));
  expectMinor(
    "This month's sales",
    dashboard.salesThisMonth.netAfterCreditsMinor,
    totalOf(monthReport, "netAfterCredits"),
  );
  expectMinor("Receivables", dashboard.receivables.totalMinor, totalOf(ageing, "total"));
  const overdueAgeing =
    totalOf(ageing, "days1to30") +
    totalOf(ageing, "days31to60") +
    totalOf(ageing, "days61to90") +
    totalOf(ageing, "over90");
  expectMinor("Overdue receivables", dashboard.receivables.overdueMinor, overdueAgeing);
  expectCount("Overdue invoice count", dashboard.overdueInvoices.count, overdue.rows.length);
  expectMinor("Overdue invoice total", dashboard.overdueInvoices.totalMinor, totalOf(overdue, "open"));

  if (dashboard.financeVisible) {
    const balances = await runReport(db, context, accountBalancesReport, {
      preset: "custom",
      from: monthReport.period.from,
      to: today,
      filters: { side: "balance_sheet" },
      now,
    });
    const codeIndex = balances.columns.findIndex((column) => column.key === "code");
    const balanceIndex = balances.columns.findIndex((column) => column.key === "balance");
    let cashTotal = 0n;
    const accounts: { code: string; balanceMinor: string }[] = [];
    for (const cells of balances.rows) {
      const code = cells[codeIndex]?.text ?? "";
      if (code !== "1000" && code !== "1010" && code !== "1020") continue;
      const minor = parseMoney(cells[balanceIndex]?.text ?? "0", balances.currency);
      if (minor === 0n) continue;
      cashTotal += minor;
      accounts.push({ code, balanceMinor: minor.toString() });
    }
    if (!dashboard.cashAndBank) {
      problems.push("Dashboard cash and bank is hidden even though ledger.read is allowed");
    } else {
      expectMinor("Cash and bank", dashboard.cashAndBank.totalMinor, cashTotal);
      const got = dashboard.cashAndBank.accounts.map((account) => `${account.code}:${account.balanceMinor}`).join(",");
      const want = accounts.map((account) => `${account.code}:${account.balanceMinor}`).join(",");
      if (got !== want) problems.push(`Dashboard cash accounts ${got} do not equal the report ${want}`);
    }
    const expenses = await runReport(db, context, expenseSummaryReport, { preset: "this_month", now });
    if (!dashboard.expensesThisMonth) {
      problems.push("Dashboard expenses are hidden even though ledger.read is allowed");
    } else {
      expectMinor("Expenses this month", dashboard.expensesThisMonth.totalMinor, totalOf(expenses, "total"));
    }
    const jobs = await withTenant(db, context, (tx) =>
      tx.query<{ failed: number; due: number }>(
        `select
           coalesce(sum(case when failure_count > 0 or last_error <> '' then 1 else 0 end), 0)::int as failed,
           coalesce(sum(case when next_run_on <= $2::date then 1 else 0 end), 0)::int as due
           from expense_templates
          where business_id = $1 and active`,
        [context.businessId, today],
      ),
    );
    if (dashboard.jobStatus) {
      expectCount("Failed recurring templates", dashboard.jobStatus.failed, Number(jobs[0]?.failed ?? 0));
      expectCount("Due recurring templates", dashboard.jobStatus.due, Number(jobs[0]?.due ?? 0));
    } else {
      problems.push("Dashboard job status is hidden even though ledger.read is allowed");
    }
  }

  return { today, problems };
}

export async function assertDashboardReconciles(
  db: Db,
  context: PermissionContext,
  now: Date = new Date(),
): Promise<DashboardReconciliation> {
  const reconciliation = await reconcileDashboard(db, context, now);
  if (reconciliation.problems.length > 0) {
    throw new Error(`Dashboard does not reconcile: ${reconciliation.problems.join("; ")}`);
  }
  return reconciliation;
}

/** Read every text string drawn in a PDF made by pdf-lib, decoding embedded subset fonts via their ToUnicode CMaps. */
export function pdfDrawnText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes).toString("latin1");
  // Collect ToUnicode CMaps from every font in the document so subset glyph
  // codes can be mapped back to Unicode text.
  const cmap = new Map<number, string>();
  let cmapStreams = 0;
  const streamPattern = /(?<!end)stream\r?\n/g;
  let streamMatch: RegExpExecArray | null;
  while ((streamMatch = streamPattern.exec(raw)) !== null) {
    const start = streamMatch.index + streamMatch[0].length;
    const end = raw.indexOf("endstream", start);
    if (end === -1) continue;
    let content = Buffer.from(raw.slice(start, end), "latin1");
    const dictionaryStart = raw.lastIndexOf("<<", streamMatch.index);
    const dictionary = raw.slice(dictionaryStart, streamMatch.index);
    if (dictionary.includes("/FlateDecode")) {
      try {
        content = inflateSync(content);
      } catch {
        continue;
      }
    }
    const text = content.toString("latin1");
    if (!text.includes("beginbfchar") && !text.includes("beginbfrange")) continue;
    cmapStreams++;
    // bfchar: <srcCode> <dstUnicode>
    const bfcharSection = text.match(/beginbfchar([\s\S]*?)endbfchar/g);
    for (const section of bfcharSection ?? []) {
      const pairRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
      let pair: RegExpExecArray | null;
      while ((pair = pairRe.exec(section)) !== null) {
        const src = parseInt(pair[1]!, 16);
        const dstHex = pair[2]!;
        let dst = "";
        for (let i = 0; i + 4 <= dstHex.length; i += 4) {
          dst += String.fromCharCode(parseInt(dstHex.slice(i, i + 4), 16));
        }
        if (dst === "") dst = String.fromCharCode(parseInt(dstHex, 16));
        cmap.set(src, dst);
      }
    }
    // bfrange: <start> <end> <dstStart>
    const bfrangeSection = text.match(/beginbfrange([\s\S]*?)endbfrange/g);
    for (const section of bfrangeSection ?? []) {
      const rangeRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
      let range: RegExpExecArray | null;
      while ((range = rangeRe.exec(section)) !== null) {
        const startCode = parseInt(range[1]!, 16);
        const endCode = parseInt(range[2]!, 16);
        const dstStart = parseInt(range[3]!, 16);
        for (let code = startCode; code <= endCode; code++) {
          cmap.set(code, String.fromCharCode(dstStart + (code - startCode)));
        }
      }
    }
  }

  const drawn: string[] = [];
  const contentPattern = /(?<!end)stream\r?\n/g;
  let contentMatch: RegExpExecArray | null;
  while ((contentMatch = contentPattern.exec(raw)) !== null) {
    const start = contentMatch.index + contentMatch[0].length;
    const end = raw.indexOf("endstream", start);
    if (end === -1) continue;
    let content = Buffer.from(raw.slice(start, end), "latin1");
    const dictionaryStart = raw.lastIndexOf("<<", contentMatch.index);
    const dictionary = raw.slice(dictionaryStart, contentMatch.index);
    if (dictionary.includes("/FlateDecode")) {
      try {
        content = inflateSync(content);
      } catch {
        continue;
      }
    }
    const text = content.toString("latin1");
    if (!text.includes("Tj")) continue;
    const shown = /(?:\((?<literal>(?:[^()\\]|\\.)*)\)|<(?<hex>[0-9A-Fa-f\s]+)>)\s*Tj/g;
    let token: RegExpExecArray | null;
    while ((token = shown.exec(text)) !== null) {
      if (token.groups?.literal !== undefined) {
        drawn.push(token.groups.literal.replace(/\\([()\\])/g, "$1"));
      } else {
        const hex = (token.groups?.hex ?? "").replace(/\s+/g, "");
        if (cmap.size > 0 && hex.length % 4 === 0) {
          let decoded = "";
          for (let i = 0; i + 4 <= hex.length; i += 4) {
            const code = parseInt(hex.slice(i, i + 4), 16);
            const mapped = cmap.get(code);
            decoded += mapped !== undefined ? mapped : String.fromCharCode(code);
          }
          drawn.push(decoded);
        } else {
          let decoded = "";
          for (let i = 0; i + 2 <= hex.length; i += 2) {
            decoded += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
          }
          drawn.push(decoded);
        }
      }
    }
  }
  return drawn.join("\n");
}

export function workbookRowsFor(bytes: Uint8Array): unknown[][] {
  const workbook = XLSX.read(bytes, { type: "array" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]!]!;
  return XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: "" }) as unknown[][];
}

export type ReportExportReconciliation = {
  reportId: string;
  format: "xlsx" | "pdf";
  problems: string[];
};

/**
 * One export must equal the screen result: the same runner result, and every
 * heading, row and total readable back out of the file.
 */
export async function reconcileReportExport<Row extends ReportRow>(
  db: Db,
  context: PermissionContext,
  definition: ReportDefinition<Row>,
  options: RunReportOptions,
  format: "xlsx" | "pdf",
): Promise<ReportExportReconciliation> {
  const screen = await runReport(db, context, definition, options);
  const file = await exportReport(db, context, definition, options, format);
  const problems: string[] = [];
  if (JSON.stringify(file.result) !== JSON.stringify(screen)) {
    problems.push(`The ${format} export used a different result from the screen`);
  }
  if (format === "xlsx") {
    const rows = workbookRowsFor(file.bytes);
    const header = reportHeaderRow(screen);
    const expectedHeader = screen.columns.map((column) => column.label);
    if (JSON.stringify(rows[header]) !== JSON.stringify(expectedHeader)) {
      problems.push(`The workbook headings do not match the screen: ${JSON.stringify(rows[header])}`);
    }
    screen.rows.forEach((row, rowIndex) => {
      row.forEach((cell, columnIndex) => {
        const want = cell.numeric ?? cell.text;
        const got = rows[header + 1 + rowIndex]?.[columnIndex];
        if (got !== want) {
          problems.push(`Workbook row ${rowIndex + 1} column ${columnIndex + 1} is ${String(got)}, screen says ${String(want)}`);
        }
      });
    });
    const totalsRow = rows[reportTotalsRow(screen)] ?? [];
    screen.totals.forEach((cell, columnIndex) => {
      const want = cell.numeric ?? cell.text;
      const got = totalsRow[columnIndex];
      if (got !== want) {
        problems.push(`Workbook total column ${columnIndex + 1} is ${String(got)}, screen says ${String(want)}`);
      }
    });
  } else {
    if (!Buffer.from(file.bytes).toString("latin1").startsWith("%PDF-")) {
      problems.push("The PDF file does not start with a PDF signature");
    }
    const text = pdfDrawnText(file.bytes);
    if (!text.includes(screen.title)) problems.push("The PDF title is not on the page");
    if (!text.includes(screen.businessName)) problems.push("The PDF business name is not on the page");
    for (const row of screen.rows) {
      for (const cell of row) {
        if (cell.text && !text.includes(cell.text)) {
          problems.push(`The PDF is missing the cell text "${cell.text}"`);
        }
      }
    }
    for (const cell of screen.totals) {
      if (cell.text && !text.includes(cell.text)) {
        problems.push(`The PDF is missing the total text "${cell.text}"`);
      }
    }
  }
  return { reportId: definition.id, format, problems };
}

export async function assertReportExportReconciles<Row extends ReportRow>(
  db: Db,
  context: PermissionContext,
  definition: ReportDefinition<Row>,
  options: RunReportOptions,
  format: "xlsx" | "pdf",
): Promise<ReportExportReconciliation> {
  const reconciliation = await reconcileReportExport(db, context, definition, options, format);
  if (reconciliation.problems.length > 0) {
    throw new Error(
      `${definition.title} ${format} export does not equal the screen: ${reconciliation.problems.join("; ")}`,
    );
  }
  return reconciliation;
}
