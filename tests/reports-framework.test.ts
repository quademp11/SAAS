import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { ForbiddenError, ValidationError } from "../src/server/errors";
import { defineReport, normalizeFilters, type ReportDefinition, type ReportRow } from "../src/server/reports/definition";
import { runReport } from "../src/server/reports/runner";
import { freshDatabase } from "./support/db";
import { ownerWithBusiness } from "./support/fixtures";

setDefaultTimeout(120_000);

type FixtureRow = {
  day: string;
  invoices: number;
  net: string;
};

function fixture(): ReportDefinition<FixtureRow> {
  return defineReport<FixtureRow>({
    id: "sales_summary",
    title: "Fixture report",
    description: "A typed definition used to check the contract.",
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
    run: async () => ({ rows: [] }),
  });
}

describe("the typed report definition", () => {
  test("a definition carries its filters, columns, totals and permission", () => {
    const definition = fixture();
    expect(definition.id).toBe("sales_summary");
    expect(definition.permission).toBe("business.read");
    expect(definition.filters.map((filter) => filter.key)).toEqual(["basis"]);
    expect(definition.columns.map((column) => column.key)).toEqual(["day", "invoices", "net"]);
    expect(definition.totals).toEqual(["invoices", "net"]);
  });

  test("filters fill their default and refuse an unknown key or option", () => {
    const definition = fixture();
    expect(normalizeFilters(definition, undefined)).toEqual({ basis: "accrual" });
    expect(normalizeFilters(definition, { basis: "cash" })).toEqual({ basis: "cash" });
    expect(() => normalizeFilters(definition, { basis: "whatever" })).toThrow("cannot be");
    expect(() => normalizeFilters(definition, { extra: "x" })).toThrow("has no filter named extra");
  });

  test("a malformed definition is refused", () => {
    expect(() =>
      defineReport<FixtureRow>({
        ...fixture(),
        permission: "reports.everything" as ReportDefinition["permission"],
      }),
    ).toThrow("unknown permission");
    expect(() =>
      defineReport<FixtureRow>({
        ...fixture(),
        totals: ["missing" as keyof FixtureRow],
      }),
    ).toThrow("does not have");
    expect(() =>
      defineReport<FixtureRow>({
        ...fixture(),
        totals: ["day" as keyof FixtureRow],
      }),
    ).toThrow("cannot total a date column");
    expect(() =>
      defineReport<FixtureRow>({
        ...fixture(),
        columns: [
          { key: "day", label: "Date", kind: "date" },
          { key: "day", label: "Again", kind: "date" },
        ],
      }),
    ).toThrow("repeats column key");
    expect(() =>
      defineReport<FixtureRow>({
        ...fixture(),
        filters: [
          {
            key: "basis",
            label: "Basis",
            type: "select",
            options: [{ value: "accrual", label: "Accrual" }],
            defaultValue: "cash",
          },
        ],
      }),
    ).toThrow("default is not one of its options");
    const row: ReportRow = { day: "2026-06-01" };
    expect(row.day).toBe("2026-06-01");
  });
});

describe("the one report runner", () => {
  const definition = defineReport<FixtureRow>({
    id: "sales_summary",
    title: "Fixture report",
    description: "Runner fixture.",
    permission: "ledger.read",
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
    run: async ({ period, filters }) => ({
      rows: [
        { day: period.from, invoices: 2, net: "125050" },
        { day: period.to, invoices: 1, net: "5000" },
      ],
      notes: [`Basis ${filters.basis}`],
    }),
  });

  test("the runner resolves the business period, formats cells and totals the declared columns", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Runner Co");
    const result = await runReport(db, owner.ctx, definition, {
      preset: "this_month",
      now: new Date("2026-06-15T10:00:00Z"),
    });

    expect(result.id).toBe("sales_summary");
    expect(result.businessName).toBe("Runner Co");
    expect(result.currency).toBe("AED");
    expect(result.period).toMatchObject({ preset: "this_month", from: "2026-06-01", to: "2026-06-30", today: "2026-06-15" });
    expect(result.filters).toEqual([{ key: "basis", label: "Basis", value: "accrual", display: "Accrual" }]);
    expect(result.notes).toEqual(["Basis accrual"]);

    expect(result.rows.map((row) => row.map((cell) => cell.text))).toEqual([
      ["2026-06-01", "2", "1,250.50"],
      ["2026-06-30", "1", "50.00"],
    ]);
    expect(result.rows[0]![2]).toMatchObject({ numeric: 1250.5, align: "right", kind: "money" });
    // Totals sum the rows; the non-total text column is blank.
    expect(result.totals.map((cell) => cell.text)).toEqual(["", "3", "1,300.50"]);
    expect(result.totals[2]!.numeric).toBe(1300.5);
    expect(result.comparison).toBeNull();
  });

  test("the runner passes filters and can run the previous period for comparison", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Compare Co");
    const result = await runReport(db, owner.ctx, definition, {
      preset: "this_month",
      filters: { basis: "cash" },
      comparePrevious: true,
      now: new Date("2026-06-15T10:00:00Z"),
    });
    expect(result.notes).toEqual(["Basis cash"]);
    expect(result.comparison).not.toBeNull();
    expect(result.comparison!.period).toEqual({ from: "2026-05-02", to: "2026-05-31" });
    expect(result.comparison!.totals.map((cell) => cell.text)).toEqual(["", "3", "1,300.50"]);
  });

  test("the runner enforces the definition permission and refuses bad input", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Guard Co");
    const viewer = { ...owner.ctx, role: "viewer" as const };
    await expect(runReport(db, viewer, definition)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      runReport(db, owner.ctx, definition, { preset: "custom", from: "2026-06-30", to: "2026-06-01" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(runReport(db, owner.ctx, definition, { filters: { basis: "nope" } })).rejects.toBeInstanceOf(ValidationError);
  });
});
