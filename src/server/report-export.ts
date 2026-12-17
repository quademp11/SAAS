/**
 * The one Excel exporter and the one PDF exporter for reports. Both take the
 * runner's `ReportResult`, the same object a screen renders, so a file can
 * never show different data from the screen.
 */

import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { readFileSync } from "node:fs";
import path from "node:path";
import { brand } from "@/lib/brand";
import * as XLSX from "xlsx";
import { recordAudit } from "./audit";
import { authorize, type PermissionContext } from "./rbac";
import { withTenant, type Db } from "./db";
import { ValidationError } from "./errors";
import type { ReportDefinition, ReportRow } from "./reports/definition";
import { runReport, type ReportResult, type RunReportOptions } from "./reports/runner";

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

/* --------------------------------------------------------------- the PDF */

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 40;
const CELL_SIZE = 8.5;

/** The standard PDF fonts are WinAnsi; anything outside it is replaced. */
function cleanPdfText(text: string): string {
  return text.replace(/[^\x20-\x7E\u00A0-\u00FF]/g, "?");
}

function fitText(text: string, font: { widthOfTextAtSize: (text: string, size: number) => number }, size: number, maxWidth: number): string {
  const clean = cleanPdfText(text);
  if (font.widthOfTextAtSize(clean, size) <= maxWidth) return clean;
  let trimmed = clean;
  while (trimmed.length > 1 && font.widthOfTextAtSize(`${trimmed}...`, size) > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}...`;
}

/** Column widths: a declared width wins; otherwise the kind sets the weight. */
function reportColumnWidths(columns: ReportResult["columns"], usable: number): number[] {
  const weights = columns.map((column) =>
    column.width ?? (column.kind === "money" ? 92 : column.kind === "number" ? 62 : column.kind === "date" ? 70 : 140),
  );
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (total <= 0) return columns.map(() => usable / columns.length);
  return weights.map((weight) => (weight / total) * usable);
}

/**
 * One A4 report: header, table, totals and notes. Rows that run off the page
 * continue on a new page with the column headings repeated. Every string drawn
 * comes from the runner result, so the PDF cannot disagree with the screen.
 */
export async function reportToPdf(result: ReportResult): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const fontBytes = (name: string) => readFileSync(path.join(process.cwd(), "src", "lib", "fonts", name));
  const latinRegular = await pdf.embedFont(fontBytes("NotoSans-Regular.ttf"));
  const latinBold = await pdf.embedFont(fontBytes("NotoSans-Bold.ttf"));
  const arabicRegular = await pdf.embedFont(fontBytes("NotoSansArabic-Regular.ttf"));
  const arabicBold = await pdf.embedFont(fontBytes("NotoSansArabic-Bold.ttf"));
  const hasArabic = /[\u0600-\u06FF]/.test(JSON.stringify(result));
  const regular = hasArabic ? arabicRegular : latinRegular;
  const bold = hasArabic ? arabicBold : latinBold;  const ink = rgb(0.12, 0.13, 0.15);
  const muted = rgb(0.4, 0.42, 0.46);
  const rule = rgb(0.85, 0.86, 0.89);
  // Wide reports use landscape so their columns have room for the full text.
  const landscape = result.columns.length > 6;
  const pageWidth = landscape ? PAGE_HEIGHT : PAGE_WIDTH;
  const pageHeight = landscape ? PAGE_WIDTH : PAGE_HEIGHT;
  const usable = pageWidth - MARGIN * 2;
  const widths = reportColumnWidths(result.columns, usable);

  let page = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - MARGIN;

  // Report header.
  page.drawText(fitText(result.title, bold, 15, usable), { x: MARGIN, y: y - 12, size: 15, font: bold, color: ink });
  y -= 27;
  page.drawText(fitText(result.businessName, regular, 9, usable), { x: MARGIN, y, size: 9, font: regular, color: muted });
  y -= 12;
  page.drawText(fitText(`${result.period.label}: ${result.period.from} to ${result.period.to}`, regular, 9, usable), {
    x: MARGIN,
    y,
    size: 9,
    font: regular,
    color: muted,
  });
  y -= 12;
  const filterText = result.filters.map((filter) => `${filter.label}: ${filter.display}`).join("  |  ");
  page.drawText(fitText(`Currency ${result.currency}${filterText ? `  |  ${filterText}` : ""}`, regular, 9, usable), {
    x: MARGIN,
    y,
    size: 9,
    font: regular,
    color: muted,
  });
  y -= 18;

  const drawTableHeader = () => {
    let x = MARGIN;
    result.columns.forEach((column, index) => {
      const width = widths[index]!;
      const label = fitText(column.label, bold, CELL_SIZE, width - 6);
      const labelWidth = bold.widthOfTextAtSize(label, CELL_SIZE);
      page.drawText(label, {
        x: column.align === "right" ? x + width - 4 - labelWidth : x,
        y,
        size: CELL_SIZE,
        font: bold,
        color: muted,
      });
      x += width;
    });
    y -= 5;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: pageWidth - MARGIN, y }, thickness: 0.6, color: rule });
    y -= 13;
  };
  drawTableHeader();

  const newPageIfNeeded = (needed: number) => {
    if (y - needed >= MARGIN + 20) return;
    page = pdf.addPage([pageWidth, pageHeight]);
    y = pageHeight - MARGIN;
    page.drawText(fitText(`${result.title} (continued)`, bold, 9, usable), {
      x: MARGIN,
      y: y - 8,
      size: 9,
      font: bold,
      color: muted,
    });
    y -= 24;
    drawTableHeader();
  };

  for (const row of result.rows) {
    newPageIfNeeded(13);
    let x = MARGIN;
    row.forEach((cell, index) => {
      const column = result.columns[index]!;
      const width = widths[index]!;
      const text = fitText(cell.text, regular, CELL_SIZE, width - 6);
      const textWidth = regular.widthOfTextAtSize(text, CELL_SIZE);
      page.drawText(text, {
        x: column.align === "right" ? x + width - 4 - textWidth : x,
        y,
        size: CELL_SIZE,
        font: regular,
        color: ink,
      });
      x += width;
    });
    y -= 13;
  }

  if (result.rows.length === 0) {
    page.drawText("No data in this period.", { x: MARGIN, y, size: 9, font: regular, color: muted });
    y -= 13;
  }

  newPageIfNeeded(28);
  y += 4;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: pageWidth - MARGIN, y }, thickness: 0.6, color: rule });
  y -= 12;
  let totalX = MARGIN;
  result.totals.forEach((cell, index) => {
    const column = result.columns[index]!;
    const width = widths[index]!;
    const text = fitText(cell.text, bold, CELL_SIZE, width - 6);
    if (text) {
      const textWidth = bold.widthOfTextAtSize(text, CELL_SIZE);
      page.drawText(text, {
        x: column.align === "right" ? totalX + width - 4 - textWidth : totalX,
        y,
        size: CELL_SIZE,
        font: bold,
        color: ink,
      });
    }
    totalX += width;
  });
  y -= 18;

  const wrapText = (text: string, font: typeof regular, size: number, maxWidth: number) => {
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let current = "";
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(test, size) <= maxWidth) current = test;
      else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines.length > 0 ? lines : [text];
  };
  for (const note of result.notes) {
    for (const line of wrapText(note, regular, 8.5, usable)) {
      newPageIfNeeded(12);
      page.drawText(line, { x: MARGIN, y, size: 8.5, font: regular, color: muted });
      y -= 12;
    }
  }

  // Page numbers and a brand footer on every page.
  const pages = pdf.getPages();
  pages.forEach((p, index) => {
    const footer = `${brand.name}  |  Page ${index + 1} of ${pages.length}`;
    p.drawText(footer, { x: MARGIN, y: 18, size: 8, font: regular, color: muted });
  });

  return pdf.save();
}

/* --------------------------------------------------------------- the entry */

export type ReportFileFormat = "pdf" | "xlsx";

export type ReportExport = {
  format: ReportFileFormat;
  filename: string;
  contentType: string;
  bytes: Uint8Array;
  /** The exact result the screen renders, and the data both files were made from. */
  result: ReportResult;
};

export function reportFilename(result: ReportResult, format: ReportFileFormat): string {
  const base = `${result.id}-${result.period.from}-to-${result.period.to}`.replace(/[^a-z0-9-]/gi, "-");
  return `${base}.${format}`;
}

/**
 * The one way a report becomes a file: check `export.data`, run the same
 * runner the screen uses, then write the requested format from that result.
 */
export async function exportReport<Row extends ReportRow>(
  db: Db,
  context: PermissionContext,
  definition: ReportDefinition<Row>,
  options: RunReportOptions,
  format: ReportFileFormat,
): Promise<ReportExport> {
  authorize(context, "export.data");
  if (format !== "pdf" && format !== "xlsx") throw new ValidationError("Format must be pdf or xlsx");
  const result = await runReport(db, context, definition, options);
  const bytes = format === "xlsx" ? reportToXlsx(result) : await reportToPdf(result);
  await withTenant(db, context, (tx) =>
    recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "report.export",
      entity: "report",
      entityId: null,
      after: {
        reportId: result.id,
        format,
        preset: result.period.preset,
        from: result.period.from,
        to: result.period.to,
        filters: Object.fromEntries(result.filters.map((filter) => [filter.key, filter.value])),
        comparePrevious: options.comparePrevious === true,
      },
    }),
  );
  return {
    format,
    filename: reportFilename(result, format),
    contentType:
      format === "xlsx"
        ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        : "application/pdf",
    bytes,
    result,
  };
}
