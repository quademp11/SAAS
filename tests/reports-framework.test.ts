import { describe, expect, test } from "bun:test";
import { defineReport, normalizeFilters, type ReportDefinition, type ReportRow } from "../src/server/reports/definition";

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
