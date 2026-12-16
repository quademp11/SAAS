import { describe, expect, setDefaultTimeout, test } from "bun:test";
import * as XLSX from "xlsx";
import { defineReport } from "../src/server/reports/definition";
import { runReport, type ReportResult } from "../src/server/reports/runner";
import { reportHeaderRow, reportSheetRows, reportToXlsx, reportTotalsRow } from "../src/server/report-export";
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
