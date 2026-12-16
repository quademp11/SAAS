/**
 * The one report runner.
 *
 * It authorizes the caller with the definition's permission, resolves the
 * period in the business time zone, runs the definition's typed query and turns
 * raw rows into display cells and totals. The screen and both exporters read
 * this one result, so they cannot disagree.
 */

import { formatMoney, exponentFor } from "@/domain/money";
import {
  localDateIn,
  previousPeriod,
  resolvePreset,
  type DateRange,
  type ReportPreset,
  type ResolvedPeriod,
} from "@/domain/report-period";
import { withTenant, type Db } from "../db";
import { ValidationError } from "../errors";
import { authorize, type PermissionContext } from "../rbac";
import { reportBusiness } from "../report-business";
import {
  normalizeFilters,
  type ReportAlign,
  type ReportColumn,
  type ReportColumnKind,
  type ReportDefinition,
  type ReportFilters,
  type ReportId,
  type ReportRow,
} from "./definition";

export type ReportCell = {
  key: string;
  kind: ReportColumnKind;
  align: ReportAlign;
  /** What the screen and the PDF show. */
  text: string;
  /** The number written to Excel; null for text and date cells. */
  numeric: number | null;
};

export type ReportComparison = {
  period: DateRange;
  totals: ReportCell[];
};

export type ReportResult = {
  id: ReportId;
  title: string;
  description: string;
  businessName: string;
  currency: string;
  timezone: string;
  period: { preset: ReportPreset; label: string; from: string; to: string; today: string };
  comparison: ReportComparison | null;
  filters: { key: string; label: string; value: string; display: string }[];
  columns: { key: string; label: string; kind: ReportColumnKind; align: ReportAlign; width: number | null }[];
  rows: ReportCell[][];
  totals: ReportCell[];
  notes: string[];
  generatedAt: string;
};

export type RunReportOptions = {
  preset?: ReportPreset;
  from?: string;
  to?: string;
  filters?: ReportFilters;
  comparePrevious?: boolean;
  now?: Date;
};

function defaultAlign(kind: ReportColumnKind): ReportAlign {
  return kind === "money" || kind === "number" ? "right" : "left";
}

function formatCell(column: ReportColumn | ReportColumn<never>, raw: unknown, currency: string): ReportCell {
  const key = String(column.key);
  const align = column.align ?? defaultAlign(column.kind);
  if (raw === null || raw === undefined || raw === "") {
    return { key, kind: column.kind, align, text: "", numeric: null };
  }
  if (column.kind === "money") {
    const minor = typeof raw === "bigint" ? raw : BigInt(String(raw));
    const text = formatMoney(minor, currency);
    return { key, kind: column.kind, align, text, numeric: Number(text.replace(/,/g, "")) };
  }
  if (column.kind === "number") {
    const value = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isFinite(value)) throw new Error(`Report ${key} is not a finite number`);
    return { key, kind: column.kind, align, text: String(value), numeric: value };
  }
  return { key, kind: column.kind, align, text: String(raw), numeric: null };
}

function formatRow(definition: ReportDefinition<never>, row: ReportRow, currency: string): ReportCell[] {
  return definition.columns.map((column) => formatCell(column as ReportColumn, row[String(column.key)], currency));
}

/** Sum only the columns the definition declares as totals. */
function totalRow(definition: ReportDefinition<never>, rows: ReportRow[], currency: string): ReportCell[] {
  const totalKeys = new Set(definition.totals.map(String));
  return definition.columns.map((column) => {
    const key = String(column.key);
    if (!totalKeys.has(key)) return formatCell(column as ReportColumn, null, currency);
    if (column.kind === "money") {
      let sum = 0n;
      for (const row of rows) {
        const value = row[key];
        if (value === null || value === undefined || value === "") continue;
        sum += typeof value === "bigint" ? value : BigInt(String(value));
      }
      return formatCell(column as ReportColumn, sum, currency);
    }
    if (column.kind === "number") {
      let sum = 0;
      for (const row of rows) {
        const value = row[key];
        if (value === null || value === undefined || value === "") continue;
        sum += typeof value === "number" ? value : Number(value);
      }
      return formatCell(column as ReportColumn, sum, currency);
    }
    return formatCell(column as ReportColumn, null, currency);
  });
}

function periodOrThrow(definitionId: ReportId, input: Parameters<typeof resolvePreset>[0]): ResolvedPeriod {
  try {
    return resolvePreset(input);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ValidationError(message);
  }
}

export async function runReport<Row extends ReportRow>(
  db: Db,
  context: PermissionContext,
  definition: ReportDefinition<Row>,
  options: RunReportOptions = {},
): Promise<ReportResult> {
  authorize(context, definition.permission);

  let filters: ReportFilters;
  try {
    filters = normalizeFilters(definition, options.filters);
  } catch (error) {
    throw new ValidationError(error instanceof Error ? error.message : String(error));
  }

  const now = options.now ?? new Date();
  // The runner needs only the read side of the definition; formatting is typed
  // against the same columns and raw rows.
  const untyped = definition as unknown as ReportDefinition<never>;

  return withTenant(db, context, async (tx) => {
    const business = await reportBusiness(tx, context.businessId);
    const today = localDateIn(business.timezone, now);
    const period = periodOrThrow(definition.id, {
      preset: options.preset ?? "this_month",
      today,
      fiscalYearStartMonth: business.fiscalYearStartMonth,
      from: options.from,
      to: options.to,
    });
    const previousRange = options.comparePrevious ? previousPeriod(period) : null;

    const payload = await definition.run({
      tx,
      businessId: context.businessId,
      business,
      period,
      previous: previousRange,
      filters,
      now,
    });

    const rows = payload.rows.map((row) => formatRow(untyped, row as unknown as ReportRow, business.currency));
    const totals = totalRow(untyped, payload.rows as unknown as ReportRow[], business.currency);

    let comparison: ReportComparison | null = null;
    if (previousRange) {
      const previousPeriodValue: ResolvedPeriod = {
        ...previousRange,
        preset: period.preset,
        label: "Previous period",
        today,
      };
      const previousPayload = await definition.run({
        tx,
        businessId: context.businessId,
        business,
        period: previousPeriodValue,
        previous: null,
        filters,
        now,
      });
      comparison = {
        period: previousRange,
        totals: totalRow(untyped, previousPayload.rows as unknown as ReportRow[], business.currency),
      };
    }

    return {
      id: definition.id,
      title: definition.title,
      description: definition.description,
      businessName: business.name,
      currency: business.currency,
      timezone: business.timezone,
      period: { preset: period.preset, label: period.label, from: period.from, to: period.to, today },
      comparison,
      filters: definition.filters.map((filter) => {
        const value = filters[filter.key]!;
        return {
          key: filter.key,
          label: filter.label,
          value,
          display: filter.options.find((option) => option.value === value)?.label ?? value,
        };
      }),
      columns: definition.columns.map((column) => ({
        key: String(column.key),
        label: column.label,
        kind: column.kind,
        align: column.align ?? defaultAlign(column.kind),
        width: column.width ?? null,
      })),
      rows,
      totals,
      notes: payload.notes ?? [],
      generatedAt: now.toISOString(),
    };
  });
}

/** Decimal places for a currency, exported so exporters stay currency-aware. */
export function currencyDecimals(currency: string): number {
  return exponentFor(currency);
}
