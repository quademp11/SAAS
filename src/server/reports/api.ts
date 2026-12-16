/** Shared helpers for the report and dashboard API routes. */

import { REPORT_PRESETS, type ReportPreset } from "@/domain/report-period";
import { withTenant, type Db } from "../db";
import { ValidationError } from "../errors";
import { can, type PermissionContext } from "../rbac";
import type { ReportDefinition, ReportFilter, ReportId, ReportRow } from "./definition";
import { REPORT_IDS } from "./definition";
import { supportsDrillDown } from "./drilldown";
import { REPORTS } from "./index";
import { runReport, type ReportResult, type RunReportOptions } from "./runner";

export function reportDefinitionFrom(value: string): ReportDefinition<ReportRow> {
  if (!(REPORT_IDS as readonly string[]).includes(value)) throw new ValidationError("Unknown report");
  return REPORTS[value as ReportId] as unknown as ReportDefinition<ReportRow>;
}

export function reportOptionsFromQuery(
  searchParams: URLSearchParams,
  definition: ReportDefinition<ReportRow>,
): RunReportOptions {
  const presetRaw = searchParams.get("preset")?.trim() || "this_month";
  if (!(REPORT_PRESETS as readonly string[]).includes(presetRaw)) {
    throw new ValidationError(`Unknown date preset: ${presetRaw}`);
  }
  const preset = presetRaw as ReportPreset;
  const from = searchParams.get("from")?.trim() || undefined;
  const to = searchParams.get("to")?.trim() || undefined;
  const compareRaw = searchParams.get("compare")?.trim().toLowerCase();
  const filters: Record<string, string> = {};
  for (const filter of definition.filters) {
    const value = searchParams.get(filter.key);
    if (value !== null && value.trim() !== "") filters[filter.key] = value.trim();
  }
  return {
    preset,
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    filters,
    comparePrevious: compareRaw === "previous" || compareRaw === "1" || compareRaw === "true",
  };
}

export type ReportListItem = {
  id: ReportId;
  title: string;
  description: string;
  permission: string;
  filters: readonly ReportFilter[];
  canExport: boolean;
  drillDown: boolean;
};

/** Reports the caller may open, using each definition's own permission. */
export function listAvailableReports(context: PermissionContext): ReportListItem[] {
  const items: ReportListItem[] = [];
  for (const id of REPORT_IDS) {
    const definition = REPORTS[id];
    if (!can(context.role, definition.permission)) continue;
    items.push({
      id,
      title: definition.title,
      description: definition.description,
      permission: definition.permission,
      filters: definition.filters,
      canExport: can(context.role, "export.data"),
      drillDown: supportsDrillDown(id),
    });
  }
  return items;
}

export type ReportScreenResponse = {
  report: ReportResult;
  filterOptions: readonly ReportFilter[];
  canExport: boolean;
  drillDown: boolean;
};

export async function reportScreen(
  db: Db,
  context: PermissionContext,
  definition: ReportDefinition<ReportRow>,
  options: RunReportOptions,
): Promise<ReportScreenResponse> {
  const report = await runReport(db, context, definition, options);
  return {
    report,
    filterOptions: definition.filters,
    canExport: can(context.role, "export.data"),
    drillDown: supportsDrillDown(definition.id),
  };
}

export { withTenant };
