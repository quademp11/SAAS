import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { inflateSync } from "node:zlib";
import * as XLSX from "xlsx";
import { ForbiddenError } from "../src/server/errors";
import { defineReport } from "../src/server/reports/definition";
import { runReport, type ReportResult } from "../src/server/reports/runner";
import {
  exportReport,
  reportHeaderRow,
  reportSheetRows,
  reportToPdf,
  reportToXlsx,
  reportTotalsRow,
} from "../src/server/report-export";
import { pdfDrawnText } from "../src/server/reports/reconciliation-c2";
import { freshDatabase } from "./support/db";
import { ownerWithBusiness } from "./support/fixtures";

setDefaultTimeout(120_000);

type ExportRow = {
  day: string;
  invoices: number;
  net: string;
};

const definition = defineReport<ExportRow>({
  id: "sales_summary",
  title: "Export fixture",
  description: "Report export fixture.",
  permission: "business.read",
  filters: [
    {
      key: "basis",
      label: "Basis",
      type: "select",
      options: [
        { value: "accrual", label: "Accrual" },
        { value: "cash", label: "Cash" },
      ],
      defaultValue: "accrual",
    },
  ],
  columns: [
    { key: "day", label: "Date", kind: "date" },
    { key: "invoices", label: "Invoices", kind: "number", align: "right" },
    { key: "net", label: "Net sales", kind: "money", align: "right" },
  ],
  totals: ["invoices", "net"],
  run: async ({ period }) => ({
    rows: [
      { day: period.from, invoices: 2, net: "125050" },
      { day: period.to, invoices: 1, net: "5000" },
    ],
    notes: ["A note under the table."],
  }),
});

async function fixtureResult(): Promise<ReportResult> {
  const { db } = await freshDatabase();
  const owner = await ownerWithBusiness(db, "Export Co");
  return runReport(db, owner.ctx, definition, { preset: "this_month", now: new Date("2026-06-15T10:00:00Z") });
}

function readWorkbook(bytes: Uint8Array): (string | number | boolean | null)[][] {
  const workbook = XLSX.read(bytes, { type: "array" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]!]!;
  return XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: "" }) as (string | number | boolean | null)[][];
}

/** Read the drawn text back out of a PDF made by pdf-lib. */
function pdfText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes).toString("latin1");
  const drawn: string[] = [];
  const streamPattern = /(?<!end)stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = streamPattern.exec(raw)) !== null) {
    const start = match.index + match[0].length;
    const end = raw.indexOf("endstream", start);
    if (end === -1) continue;
    let content = Buffer.from(raw.slice(start, end), "latin1");
    const dictionaryStart = raw.lastIndexOf("<<", match.index);
    const dictionary = raw.slice(dictionaryStart, match.index);
    if (dictionary.includes("/FlateDecode")) {
      try {
        content = inflateSync(content);
      } catch {
        continue;
      }
    }
    const text = content.toString("latin1");
    if (!text.includes("Tj")) continue;
    // pdf-lib writes text as a hex string <...> Tj; literal (...) Tj is accepted too.
    const shown = /(?:\((?<literal>(?:[^()\\]|\\.)*)\)|<(?<hex>[0-9A-Fa-f\s]+)>)\s*Tj/g;
    let token: RegExpExecArray | null;
    while ((token = shown.exec(text)) !== null) {
      if (token.groups?.literal !== undefined) {
        drawn.push(token.groups.literal.replace(/\\([()\\])/g, "$1"));
      } else {
        const hex = (token.groups?.hex ?? "").replace(/\s+/g, "");
        drawn.push(Buffer.from(hex, "hex").toString("latin1"));
      }
    }
  }
  return drawn.join("\n");
}

describe("the one Excel report exporter", () => {
  test("the workbook carries the report title, headings, rows and totals", async () => {
    const result = await fixtureResult();
    const bytes = reportToXlsx(result);
    // A real xlsx is a zip container.
    expect(Array.from(bytes.slice(0, 2))).toEqual([0x50, 0x4b]);

    const rows = readWorkbook(bytes);
    expect(rows[0]![0]).toBe("Export fixture");
    expect(rows[1]![0]).toBe("Export Co");
    expect(rows[2]![0]).toBe("This month: 2026-06-01 to 2026-06-30");
    expect(rows[3]!.slice(0, 2)).toEqual(["Currency", "AED"]);

    const header = reportHeaderRow(result);
    expect(rows[header]).toEqual(["Date", "Invoices", "Net sales"]);
    // Numbers stay numeric for Excel; dates stay text.
    expect(rows[header + 1]).toEqual(["2026-06-01", 2, 1250.5]);
    expect(rows[header + 2]).toEqual(["2026-06-30", 1, 50]);
    expect(rows[reportTotalsRow(result)]).toEqual(["", 3, 1300.5]);
    expect(rows[reportTotalsRow(result) + 2]![0]).toBe("A note under the table.");
  });

  test("the sheet rows match the runner result cell for cell", async () => {
    const result = await fixtureResult();
    const sheet = reportSheetRows(result);
    const header = reportHeaderRow(result);
    expect(sheet[header]).toEqual(result.columns.map((column) => column.label));
    result.rows.forEach((row, rowIndex) => {
      row.forEach((cell, columnIndex) => {
        expect(sheet[header + 1 + rowIndex]![columnIndex]).toBe(cell.numeric ?? cell.text);
      });
    });
    result.totals.forEach((cell, columnIndex) => {
      expect(sheet[reportTotalsRow(result)]![columnIndex]).toBe(cell.numeric ?? cell.text);
    });
  });
});

describe("the one PDF report exporter", () => {
  test("the PDF carries the header, headings, every row, totals and notes", async () => {
    const result = await fixtureResult();
    const bytes = await reportToPdf(result);
    expect(Buffer.from(bytes).toString("latin1").startsWith("%PDF-")).toBe(true);

    const text = pdfDrawnText(bytes);
    expect(text).toContain("Export fixture");
    expect(text).toContain("Export Co");
    expect(text).toContain("This month: 2026-06-01 to 2026-06-30");
    expect(text).toContain("Currency AED");
    expect(text).toContain("Basis: Accrual");
    expect(text).toContain("Net sales");
    for (const row of result.rows) {
      for (const cell of row) {
        if (cell.text) expect(text).toContain(cell.text);
      }
    }
    expect(text).toContain("1,300.50");
    expect(text).toContain("A note under the table.");
  });
});

describe("exports use the same data as the screen", () => {
  function expectWorkbookMatches(bytes: Uint8Array, result: ReportResult) {
    const rows = readWorkbook(bytes);
    const header = reportHeaderRow(result);
    expect(rows[header]).toEqual(result.columns.map((column) => column.label));
    result.rows.forEach((row, rowIndex) => {
      row.forEach((cell, columnIndex) => {
        expect(rows[header + 1 + rowIndex]![columnIndex]).toBe(cell.numeric ?? cell.text);
      });
    });
    result.totals.forEach((cell, columnIndex) => {
      expect(rows[reportTotalsRow(result)]![columnIndex]).toBe(cell.numeric ?? cell.text);
    });
  }

  function expectPdfMatches(bytes: Uint8Array, result: ReportResult) {
    const text = pdfDrawnText(bytes);
    expect(text).toContain(result.title);
    expect(text).toContain(result.businessName);
    for (const row of result.rows) {
      for (const cell of row) {
        if (cell.text) expect(text).toContain(cell.text);
      }
    }
    for (const cell of result.totals) {
      if (cell.text) expect(text).toContain(cell.text);
    }
  }

  test("the screen result, the workbook and the PDF carry the same rows and totals", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Same Data Co");
    const options = { preset: "this_month" as const, now: new Date("2026-06-15T10:00:00Z") };
    const screen = await runReport(db, owner.ctx, definition, options);

    const excel = await exportReport(db, owner.ctx, definition, options, "xlsx");
    expect(excel.format).toBe("xlsx");
    expect(excel.filename).toBe("sales-summary-2026-06-01-to-2026-06-30.xlsx");
    expect(excel.result).toEqual(screen);
    expectWorkbookMatches(excel.bytes, screen);

    const pdf = await exportReport(db, owner.ctx, definition, options, "pdf");
    expect(pdf.format).toBe("pdf");
    expect(pdf.filename).toBe("sales-summary-2026-06-01-to-2026-06-30.pdf");
    expect(pdf.result).toEqual(screen);
    expect(Buffer.from(pdf.bytes).toString("latin1").startsWith("%PDF-")).toBe(true);
    expectPdfMatches(pdf.bytes, screen);
  });

  test("a viewer can see the report but cannot export it without export.data", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Export Guard Co");
    const viewer = { ...owner.ctx, role: "viewer" as const };
    const options = { preset: "this_month" as const, now: new Date("2026-06-15T10:00:00Z") };
    // The fixture report itself needs business.read, which a viewer has.
    await expect(runReport(db, viewer, definition, options)).resolves.toMatchObject({ id: "sales_summary" });
    await expect(exportReport(db, viewer, definition, options, "xlsx")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(exportReport(db, viewer, definition, options, "pdf")).rejects.toBeInstanceOf(ForbiddenError);
  });
});
