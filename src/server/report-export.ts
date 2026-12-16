/**
 * The one Excel exporter and the one PDF exporter for reports. Both take the
 * runner's `ReportResult`, the same object a screen renders, so a file can
 * never show different data from the screen.
 */

import * as XLSX from "xlsx";
import type { ReportResult } from "./reports/runner";

/** Row of the column headings inside the sheet. */
export function reportHeaderRow(result: ReportResult): number {
  // Title, business name, period, currency, one row per filter, one blank row.
  return 5 + result.filters.length;
}

/** Row of the totals line inside the sheet. */
export function reportTotalsRow(result: ReportResult): number {
  return reportHeaderRow(result) + 1 + result.rows.length + 1;
}

/** The sheet as plain rows, kept in one place for the writer and the test. */
export function reportSheetRows(result: ReportResult): (string | number)[][] {
  return [
    [result.title],
    [result.businessName],
    [`${result.period.label}: ${result.period.from} to ${result.period.to}`],
    ["Currency", result.currency],
    ...result.filters.map((filter) => [filter.label, filter.display]),
    [],
    result.columns.map((column) => column.label),
    ...result.rows.map((row) => row.map((cell) => cell.numeric ?? cell.text)),
    [],
    result.totals.map((cell) => cell.numeric ?? cell.text),
    ...(result.notes.length > 0 ? [[], ...result.notes.map((note) => [note])] : []),
  ];
}

export function reportToXlsx(result: ReportResult): Uint8Array {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(reportSheetRows(result)), "Report");
  const bytes = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new Uint8Array(bytes);
}
