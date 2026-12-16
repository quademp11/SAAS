/**
 * One typed definition per report.
 *
 * A definition says what a report needs (its filters and permission), what it
 * shows (its columns), which of those columns carry a total, and how to read the
 * rows. The runner, the screen and both exporters consume the same definition,
 * so a report cannot exist without its permission, and a total can only name a
 * column the report actually has.
 */

import type { DateRange, ResolvedPeriod } from "@/domain/report-period";
import type { Tx } from "../db";
import { PERMISSIONS, type Permission } from "../rbac";
import type { ReportBusiness } from "../report-business";

export const REPORT_IDS = [
  "sales_summary",
  "receivables_ageing",
  "profit_loss",
  "expense_summary",
  "tax_summary",
  "account_balances",
  "overdue_invoices",
] as const;
export type ReportId = (typeof REPORT_IDS)[number];

export type ReportColumnKind = "text" | "date" | "money" | "number";
export type ReportAlign = "left" | "right";

/** Raw values a report reads. Money is integer minor units as a decimal string. */
export type ReportRowValue = string | number | bigint | null;
export type ReportRow = Record<string, ReportRowValue>;

export type ReportColumn<Row extends ReportRow = ReportRow> = {
  key: Extract<keyof Row, string>;
  label: string;
  kind: ReportColumnKind;
  align?: ReportAlign;
  /** Preferred PDF column width in points. */
  width?: number;
};

export type ReportFilterOption = { value: string; label: string };

export type ReportFilter = {
  key: string;
  label: string;
  type: "select";
  options: readonly ReportFilterOption[];
  defaultValue: string;
};

export type ReportFilters = Record<string, string>;

export type ReportContext = {
  tx: Tx;
  businessId: string;
  business: ReportBusiness;
  period: ResolvedPeriod;
  /** Set only when the caller asked to compare with the previous period. */
  previous: DateRange | null;
  filters: ReportFilters;
  now: Date;
};

export type ReportPayload<Row extends ReportRow = ReportRow> = {
  rows: Row[];
  notes?: string[];
};

export type ReportDefinition<Row extends ReportRow = ReportRow> = {
  id: ReportId;
  title: string;
  description: string;
  permission: Permission;
  filters: readonly ReportFilter[];
  columns: readonly ReportColumn<Row>[];
  totals: readonly Extract<keyof Row, string>[];
  run(input: ReportContext): Promise<ReportPayload<Row>>;
};

const KNOWN_PERMISSIONS = new Set<string>(PERMISSIONS);

/**
 * Declare a report definition and fail at startup if it is malformed: an
 * unknown permission, duplicate keys, or a total on a missing or text column.
 */
export function defineReport<Row extends ReportRow>(definition: ReportDefinition<Row>): ReportDefinition<Row> {
  if (!(REPORT_IDS as readonly string[]).includes(definition.id)) {
    throw new Error(`Unknown report id: ${String(definition.id)}`);
  }
  if (!KNOWN_PERMISSIONS.has(definition.permission)) {
    throw new Error(`Report ${definition.id} names an unknown permission: ${definition.permission}`);
  }
  if (definition.columns.length === 0) {
    throw new Error(`Report ${definition.id} must define at least one column`);
  }

  const columnKinds = new Map<string, ReportColumnKind>();
  for (const column of definition.columns) {
    const key = String(column.key);
    if (columnKinds.has(key)) throw new Error(`Report ${definition.id} repeats column key: ${key}`);
    columnKinds.set(key, column.kind);
  }
  for (const key of definition.totals) {
    const columnKey = String(key);
    const kind = columnKinds.get(columnKey);
    if (kind === undefined) {
      throw new Error(`Report ${definition.id} totals a column it does not have: ${columnKey}`);
    }
    if (kind !== "money" && kind !== "number") {
      throw new Error(`Report ${definition.id} cannot total a ${kind} column: ${columnKey}`);
    }
  }

  const filterKeys = new Set<string>();
  for (const filter of definition.filters) {
    if (filterKeys.has(filter.key)) throw new Error(`Report ${definition.id} repeats filter key: ${filter.key}`);
    filterKeys.add(filter.key);
    if (filter.options.length === 0) throw new Error(`Filter ${filter.key} has no options`);
    if (!filter.options.some((option) => option.value === filter.defaultValue)) {
      throw new Error(`Filter ${filter.key} default is not one of its options`);
    }
    if (new Set(filter.options.map((option) => option.value)).size !== filter.options.length) {
      throw new Error(`Filter ${filter.key} repeats an option value`);
    }
  }

  return definition;
}

/** Fill every filter with its default; refuse an unknown key or option value. */
export function normalizeFilters<Row extends ReportRow>(
  definition: ReportDefinition<Row>,
  input: ReportFilters | undefined,
): ReportFilters {
  const normalized: ReportFilters = {};
  for (const filter of definition.filters) {
    const value = input?.[filter.key] ?? filter.defaultValue;
    if (!filter.options.some((option) => option.value === value)) {
      throw new Error(`Filter ${filter.key} cannot be "${value}"`);
    }
    normalized[filter.key] = value;
  }
  for (const key of Object.keys(input ?? {})) {
    if (!definition.filters.some((filter) => filter.key === key)) {
      throw new Error(`Report ${definition.id} has no filter named ${key}`);
    }
  }
  return normalized;
}
