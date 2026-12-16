/**
 * Report reconciliations. Each one reads the report through the one runner and
 * compares its totals with the source documents or the ledger. `assert*`
 * throws with every difference named, so a test fails the build on a mismatch.
 */

import { parseMoney } from "@/domain/money";
import { withTenant, type Db } from "../db";
import type { PermissionContext } from "../rbac";
import { receivablesAgeingReport } from "./receivables-ageing";
import { runReport, type ReportResult, type RunReportOptions } from "./runner";
import { salesSummaryReport } from "./sales-summary";

/** The total of one declared total column, in minor units. */
function totalMinor(result: ReportResult, key: string): bigint {
  const index = result.columns.findIndex((column) => column.key === key);
  const cell = index >= 0 ? result.totals[index] : undefined;
  if (!cell || cell.text.trim() === "") return 0n;
  return parseMoney(cell.text, result.currency);
}

export type SalesSummaryReconciliation = {
  from: string;
  to: string;
  invoiceNetMinor: string;
  invoiceTaxMinor: string;
  invoiceGrossMinor: string;
  creditNetMinor: string;
  creditTaxMinor: string;
  creditTotalMinor: string;
  reportNetMinor: string;
  reportTaxMinor: string;
  reportGrossMinor: string;
  reportCreditNetMinor: string;
  reportCreditTaxMinor: string;
  reportCreditTotalMinor: string;
  reportNetAfterCreditsMinor: string;
  problems: string[];
};

/**
 * The sales report must equal finalized invoices minus credit notes, for net,
 * tax and gross, in the same period.
 */
export async function reconcileSalesSummary(
  db: Db,
  context: PermissionContext,
  options: RunReportOptions,
): Promise<SalesSummaryReconciliation> {
  const report = await runReport(db, context, salesSummaryReport, options);
  const sums = await withTenant(db, context, (tx) =>
    tx.query<{
      inv_net: string;
      inv_tax: string;
      inv_gross: string;
      cn_net: string;
      cn_tax: string;
      cn_total: string;
    }>(
      `select
         (select coalesce(sum(net_minor), 0)::text from invoices
           where business_id = $1 and finalized_at is not null
             and issue_date >= $2::date and issue_date <= $3::date) as inv_net,
         (select coalesce(sum(tax_minor), 0)::text from invoices
           where business_id = $1 and finalized_at is not null
             and issue_date >= $2::date and issue_date <= $3::date) as inv_tax,
         (select coalesce(sum(total_minor), 0)::text from invoices
           where business_id = $1 and finalized_at is not null
             and issue_date >= $2::date and issue_date <= $3::date) as inv_gross,
         (select coalesce(sum(net_minor), 0)::text from credit_notes
           where business_id = $1 and issue_date >= $2::date and issue_date <= $3::date) as cn_net,
         (select coalesce(sum(tax_minor), 0)::text from credit_notes
           where business_id = $1 and issue_date >= $2::date and issue_date <= $3::date) as cn_tax,
         (select coalesce(sum(total_minor), 0)::text from credit_notes
           where business_id = $1 and issue_date >= $2::date and issue_date <= $3::date) as cn_total`,
      [context.businessId, report.period.from, report.period.to],
    ),
  );
  const row = sums[0]!;
  const invoiceNet = BigInt(row.inv_net);
  const invoiceTax = BigInt(row.inv_tax);
  const invoiceGross = BigInt(row.inv_gross);
  const creditNet = BigInt(row.cn_net);
  const creditTax = BigInt(row.cn_tax);
  const creditTotal = BigInt(row.cn_total);

  const reportNet = totalMinor(report, "netSales");
  const reportTax = totalMinor(report, "tax");
  const reportGross = totalMinor(report, "grossSales");
  const reportCreditNet = totalMinor(report, "creditNet");
  const reportCreditTax = totalMinor(report, "creditTax");
  const reportCreditTotal = totalMinor(report, "creditTotal");
  const reportNetAfterCredits = totalMinor(report, "netAfterCredits");

  const problems: string[] = [];
  if (reportNet !== invoiceNet) {
    problems.push(`Net sales ${reportNet} does not equal the finalized invoices' net ${invoiceNet}`);
  }
  if (reportTax !== invoiceTax) {
    problems.push(`Tax ${reportTax} does not equal the finalized invoices' tax ${invoiceTax}`);
  }
  if (reportGross !== invoiceGross) {
    problems.push(`Gross sales ${reportGross} does not equal the finalized invoices' gross ${invoiceGross}`);
  }
  if (reportCreditNet !== creditNet) {
    problems.push(`Credit note net ${reportCreditNet} does not equal credit notes ${creditNet}`);
  }
  if (reportCreditTax !== creditTax) {
    problems.push(`Credit note tax ${reportCreditTax} does not equal credit notes ${creditTax}`);
  }
  if (reportCreditTotal !== creditTotal) {
    problems.push(`Credit note total ${reportCreditTotal} does not equal credit notes ${creditTotal}`);
  }
  // Sales minus credit notes: net of credits plus tax of credits, or gross minus credit totals.
  const netAfterCredits = invoiceNet - creditNet + invoiceTax - creditTax;
  if (reportNetAfterCredits !== netAfterCredits) {
    problems.push(
      `Net after credits ${reportNetAfterCredits} does not equal invoices minus credit notes ${netAfterCredits}`,
    );
  }
  if (reportNetAfterCredits !== invoiceGross - creditTotal) {
    problems.push(
      `Net after credits ${reportNetAfterCredits} does not equal gross ${invoiceGross} minus credit note totals ${creditTotal}`,
    );
  }

  return {
    from: report.period.from,
    to: report.period.to,
    invoiceNetMinor: invoiceNet.toString(),
    invoiceTaxMinor: invoiceTax.toString(),
    invoiceGrossMinor: invoiceGross.toString(),
    creditNetMinor: creditNet.toString(),
    creditTaxMinor: creditTax.toString(),
    creditTotalMinor: creditTotal.toString(),
    reportNetMinor: reportNet.toString(),
    reportTaxMinor: reportTax.toString(),
    reportGrossMinor: reportGross.toString(),
    reportCreditNetMinor: reportCreditNet.toString(),
    reportCreditTaxMinor: reportCreditTax.toString(),
    reportCreditTotalMinor: reportCreditTotal.toString(),
    reportNetAfterCreditsMinor: reportNetAfterCredits.toString(),
    problems,
  };
}

export async function assertSalesSummaryReconciles(
  db: Db,
  context: PermissionContext,
  options: RunReportOptions,
): Promise<SalesSummaryReconciliation> {
  const reconciliation = await reconcileSalesSummary(db, context, options);
  if (reconciliation.problems.length > 0) {
    throw new Error(`Sales summary does not reconcile: ${reconciliation.problems.join("; ")}`);
  }
  return reconciliation;
}

export type ReceivablesAgeingReconciliation = {
  asOf: string;
  ageingTotalMinor: string;
  receivableMinor: string;
  problems: string[];
};

/**
 * The ageing total must equal the receivable account (1100) as of the report's
 * end date, read from the ledger entries dated on or before that day.
 */
export async function reconcileReceivablesAgeing(
  db: Db,
  context: PermissionContext,
  options: RunReportOptions,
): Promise<ReceivablesAgeingReconciliation> {
  const report = await runReport(db, context, receivablesAgeingReport, options);
  const asOf = report.period.to;
  const ageingTotal = totalMinor(report, "total");
  const balances = await withTenant(db, context, (tx) =>
    tx.query<{ balance: string }>(
      `select coalesce(sum(l.debit_minor - l.credit_minor), 0)::text as balance
         from journal_lines l
         join journal_entries e on e.business_id = l.business_id and e.id = l.entry_id
         join accounts a on a.business_id = l.business_id and a.id = l.account_id
        where l.business_id = $1 and a.code = '1100' and e.entry_date <= $2::date`,
      [context.businessId, asOf],
    ),
  );
  const receivable = BigInt(balances[0]?.balance ?? "0");
  const problems: string[] = [];
  if (ageingTotal !== receivable) {
    problems.push(`Ageing total ${ageingTotal} does not equal receivable 1100 ${receivable} as of ${asOf}`);
  }
  return {
    asOf,
    ageingTotalMinor: ageingTotal.toString(),
    receivableMinor: receivable.toString(),
    problems,
  };
}

export async function assertReceivablesAgeingReconciles(
  db: Db,
  context: PermissionContext,
  options: RunReportOptions,
): Promise<ReceivablesAgeingReconciliation> {
  const reconciliation = await reconcileReceivablesAgeing(db, context, options);
  if (reconciliation.problems.length > 0) {
    throw new Error(`Receivables ageing does not reconcile: ${reconciliation.problems.join("; ")}`);
  }
  return reconciliation;
}
