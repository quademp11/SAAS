/** The report registry: the one place a report id is turned into its definition. */

import { accountBalancesReport } from "./account-balances";
import { expenseSummaryReport } from "./expense-summary";
import { overdueInvoicesReport } from "./overdue-invoices";
import { profitLossReport } from "./profit-loss";
import { receivablesAgeingReport } from "./receivables-ageing";
import { salesSummaryReport } from "./sales-summary";
import { taxSummaryReport } from "./tax-summary";
import { REPORT_IDS, type ReportId } from "./definition";

export const REPORTS = {
  sales_summary: salesSummaryReport,
  receivables_ageing: receivablesAgeingReport,
  profit_loss: profitLossReport,
  expense_summary: expenseSummaryReport,
  tax_summary: taxSummaryReport,
  account_balances: accountBalancesReport,
  overdue_invoices: overdueInvoicesReport,
} as const;

export type RegisteredReport = (typeof REPORTS)[ReportId];

export function isReportId(value: string): value is ReportId {
  return (REPORT_IDS as readonly string[]).includes(value);
}

export function reportById(id: ReportId): RegisteredReport {
  return REPORTS[id];
}

export {
  accountBalancesReport,
  expenseSummaryReport,
  overdueInvoicesReport,
  profitLossReport,
  receivablesAgeingReport,
  salesSummaryReport,
  taxSummaryReport,
};
