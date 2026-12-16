"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { FileSpreadsheet, FileText, X } from "lucide-react";
import { Button, Card, EmptyState, Field, Input, PageHeader, SectionTitle, Select, toast } from "@/components/ui";
import { t } from "@/lib/i18n";
import { useActiveBusiness } from "@/lib/live-business";

const PRESETS = [
  "today",
  "yesterday",
  "this_week",
  "this_month",
  "last_month",
  "this_quarter",
  "fiscal_year_to_date",
  "custom",
] as const;
type Preset = (typeof PRESETS)[number];

type ReportCell = {
  key: string;
  kind: string;
  align: string;
  text: string;
  numeric: number | null;
};

type ReportColumn = { key: string; label: string; kind: string; align: string; width: number | null };
type ReportFilterOption = { value: string; label: string };
type ReportFilter = { key: string; label: string; type: "select"; options: ReportFilterOption[]; defaultValue: string };

type ReportResult = {
  id: string;
  title: string;
  description: string;
  businessName: string;
  currency: string;
  timezone: string;
  period: { preset: Preset; label: string; from: string; to: string; today: string };
  comparison: { period: { from: string; to: string }; totals: ReportCell[] } | null;
  filters: { key: string; label: string; value: string; display: string }[];
  columns: ReportColumn[];
  rows: ReportCell[][];
  totals: ReportCell[];
  notes: string[];
  generatedAt: string;
};

type ReportResponse = {
  report: ReportResult;
  filterOptions: ReportFilter[];
  canExport: boolean;
  drillDown: boolean;
};

type ReportListItem = { id: string; title: string; description: string };

type SavedView = { id: string; name: string; query: Record<string, string> };

type DrillDocument = {
  kind: string;
  id: string;
  number: string;
  date: string;
  dueDate: string | null;
  party: string;
  amountMinor: string;
  amountLabel: string;
  href: string | null;
};

type DrillData = {
  reportId: string;
  row: string;
  from: string;
  to: string;
  currency: string;
  documents: DrillDocument[];
  totalMinor: string;
  totalLabel: string;
};

function isPreset(value: string | undefined): value is Preset {
  return Boolean(value && (PRESETS as readonly string[]).includes(value));
}

function reportName(id: string, fallback: string): string {
  const key = `reports.nav.${id}`;
  const translated = t(key);
  return translated === key ? fallback : translated;
}

function cellClass(column: ReportColumn, extra = ""): string {
  return `${column.align === "right" ? "text-end tnum whitespace-nowrap" : "text-start"} ${extra}`.trim();
}

export function ReportScreen({ reportId }: { reportId: string }) {
  const { business, loading: businessLoading } = useActiveBusiness();
  const businessId = business?.id;

  const [preset, setPreset] = useState<Preset>("this_month");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [compare, setCompare] = useState(false);
  const [filters, setFilters] = useState<Record<string, string>>({});

  const [response, setResponse] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reports, setReports] = useState<ReportListItem[]>([]);
  const [views, setViews] = useState<SavedView[]>([]);
  const [viewName, setViewName] = useState("");
  const [savingView, setSavingView] = useState(false);

  const [drillRow, setDrillRow] = useState<string | null>(null);
  const [drill, setDrill] = useState<DrillData | null>(null);
  const [drillLoading, setDrillLoading] = useState(false);
  const [drillError, setDrillError] = useState("");

  const queryString = useMemo(() => {
    const params = new URLSearchParams();
    params.set("preset", preset);
    if (preset === "custom") {
      if (from) params.set("from", from);
      if (to) params.set("to", to);
    }
    if (compare) params.set("compare", "previous");
    for (const [key, value] of Object.entries(filters)) {
      if (value) params.set(key, value);
    }
    return params.toString();
  }, [preset, from, to, compare, filters]);

  const customIncomplete = preset === "custom" && (!from || !to);

  // Load the report list and saved filters once per business.
  useEffect(() => {
    if (!businessId) return;
    let cancelled = false;
    (async () => {
      try {
        const [listResponse, viewResponse] = await Promise.all([
          fetch(`/api/businesses/${businessId}/reports`, { cache: "no-store" }),
          fetch(`/api/businesses/${businessId}/views?screen=reports`, { cache: "no-store" }),
        ]);
        if (!cancelled && listResponse.ok) {
          const body = (await listResponse.json()) as { reports?: ReportListItem[] };
          setReports(body.reports ?? []);
        }
        if (!cancelled && viewResponse.ok) {
          const body = (await viewResponse.json()) as { views?: SavedView[] };
          setViews(body.views ?? []);
        }
      } catch {
        /* the screen still works without the optional lists */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [businessId]);

  // Load the report result when the business, report, period or filters change.
  useEffect(() => {
    if (!businessId || customIncomplete) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    (async () => {
      try {
        const res = await fetch(`/api/businesses/${businessId}/reports/${reportId}?${queryString}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) {
          if (res.status === 403) throw new Error("forbidden");
          const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
          throw new Error(body.error?.message ?? t("reports.error"));
        }
        const body = (await res.json()) as ReportResponse;
        if (!controller.signal.aborted) {
          setResponse(body);
          setLoading(false);
        }
      } catch (caught) {
        if (controller.signal.aborted) return;
        setLoading(false);
        if (caught instanceof Error && caught.message === "forbidden") {
          setError(t("reports.forbidden"));
        } else {
          setError(caught instanceof Error && caught.message ? caught.message : t("reports.error"));
        }
      }
    })();
    return () => controller.abort();
  }, [businessId, reportId, queryString, customIncomplete]);

  // Load the underlying documents for the selected row.
  useEffect(() => {
    if (!drillRow || !businessId || !response?.drillDown || customIncomplete) {
      setDrill(null);
      setDrillError("");
      setDrillLoading(false);
      return;
    }
    const controller = new AbortController();
    setDrillLoading(true);
    setDrillError("");
    (async () => {
      try {
        const res = await fetch(
          `/api/businesses/${businessId}/reports/${reportId}/drilldown?${queryString}&row=${encodeURIComponent(drillRow)}`,
          { cache: "no-store", signal: controller.signal },
        );
        if (!res.ok) throw new Error(t("reports.drill.error"));
        const body = (await res.json()) as { drillDown?: DrillData };
        if (!controller.signal.aborted) {
          setDrill(body.drillDown ?? null);
          setDrillLoading(false);
        }
      } catch {
        if (controller.signal.aborted) return;
        setDrillLoading(false);
        setDrillError(t("reports.drill.error"));
      }
    })();
    return () => controller.abort();
  }, [drillRow, businessId, reportId, queryString, response?.drillDown, customIncomplete]);

  const changePreset = (next: Preset) => {
    setDrillRow(null);
    setPreset(next);
    if (next === "custom" && (!from || !to) && response) {
      setFrom(response.report.period.from);
      setTo(response.report.period.to);
    }
  };

  const changeFilter = (key: string, value: string) => {
    setDrillRow(null);
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const applyView = (view: SavedView) => {
    const query = view.query;
    setPreset(isPreset(query.preset) ? query.preset : "this_month");
    setFrom(query.from ?? "");
    setTo(query.to ?? "");
    setCompare(query.compare === "previous" || query.compare === "1" || query.compare === "true");
    const nextFilters: Record<string, string> = {};
    for (const filter of response?.filterOptions ?? []) {
      const value = query[filter.key];
      if (value) nextFilters[filter.key] = value;
    }
    setFilters(nextFilters);
    setDrillRow(null);
  };

  const saveView = async () => {
    if (!businessId || !viewName.trim()) return;
    setSavingView(true);
    try {
      const saved: Record<string, string> = { report: reportId, preset };
      if (preset === "custom") {
        if (from) saved.from = from;
        if (to) saved.to = to;
      }
      if (compare) saved.compare = "previous";
      for (const filter of response?.filterOptions ?? []) {
        const value = filters[filter.key] ?? filter.defaultValue;
        if (value) saved[filter.key] = value;
      }
      const res = await fetch(`/api/businesses/${businessId}/views`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ screen: "reports", name: viewName.trim(), query: saved }),
      });
      if (!res.ok) throw new Error();
      const body = (await res.json()) as { view?: SavedView };
      if (body.view) {
        setViews((current) => {
          const rest = current.filter((view) => view.name !== body.view!.name);
          return [...rest, body.view!].sort((left, right) => left.name.localeCompare(right.name));
        });
      }
      setViewName("");
      toast(t("reports.saved.savedToast"));
    } catch {
      toast(t("reports.saved.error"));
    } finally {
      setSavingView(false);
    }
  };

  const deleteView = async (view: SavedView) => {
    if (!businessId) return;
    const res = await fetch(`/api/businesses/${businessId}/views/${view.id}`, { method: "DELETE" });
    if (res.ok) {
      setViews((current) => current.filter((entry) => entry.id !== view.id));
      toast(t("reports.saved.deletedToast"));
    }
  };

  if (businessLoading) {
    return <p className="text-[12.5px] text-muted">{t("common.loading")}</p>;
  }

  if (!business) {
    return (
      <>
        <PageHeader eyebrow={t("reports.eyebrow")} title={t("reports.title")} subtitle={t("reports.noBusiness")} />
        <Card>
          <EmptyState
            icon={FileText}
            title={t("dashboard.noBusiness.title")}
            body={t("dashboard.noBusiness.body")}
            action={
              <Link href="/onboarding" className="btn btn-primary">
                {t("dashboard.noBusiness.action")}
              </Link>
            }
          />
        </Card>
      </>
    );
  }

  const report = response?.report ?? null;
  const period = report?.period;
  const drillHref = (format: "xlsx" | "pdf") =>
    `/api/businesses/${businessId}/reports/${reportId}/export?${queryString}&format=${format}`;

  return (
    <div data-testid="report-screen">
      <PageHeader
        eyebrow={t("reports.eyebrow")}
        title={report ? report.title : reportName(reportId, t("reports.title"))}
        subtitle={report?.description}
        actions={
          response?.canExport ? (
            <>
              <a className="btn btn-ghost btn-sm" href={drillHref("xlsx")}>
                <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden />
                {t("reports.exportExcel")}
              </a>
              <a className="btn btn-ghost btn-sm" href={drillHref("pdf")}>
                <FileText className="h-3.5 w-3.5" aria-hidden />
                {t("reports.exportPdf")}
              </a>
            </>
          ) : null
        }
      />

      {reports.length > 0 ? (
        <nav aria-label={t("nav.reports")} className="mb-4 flex flex-wrap gap-2">
          {reports.map((item) => {
            const active = item.id === reportId;
            return (
              <Link
                key={item.id}
                href={`/reports/${item.id}`}
                aria-current={active ? "page" : undefined}
                className={`rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors ${
                  active
                    ? "border-transparent bg-[var(--accent-soft)] text-[var(--accent-soft-ink)]"
                    : "border-line bg-[var(--surface)] text-ink-2 hover:border-[var(--line-strong)]"
                }`}
              >
                {reportName(item.id, item.title)}
              </Link>
            );
          })}
        </nav>
      ) : null}

      <Card className="mb-4">
        <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t("reports.preset")} htmlFor="report-preset">
            <Select id="report-preset" value={preset} onChange={(event) => changePreset(event.target.value as Preset)}>
              {PRESETS.map((value) => (
                <option key={value} value={value}>
                  {t(`reports.preset.${value}`)}
                </option>
              ))}
            </Select>
          </Field>
          {preset === "custom" ? (
            <>
              <Field label={t("reports.from")} htmlFor="report-from">
                <Input
                  id="report-from"
                  type="date"
                  value={from}
                  onChange={(event) => {
                    setDrillRow(null);
                    setFrom(event.target.value);
                  }}
                />
              </Field>
              <Field label={t("reports.to")} htmlFor="report-to">
                <Input
                  id="report-to"
                  type="date"
                  value={to}
                  onChange={(event) => {
                    setDrillRow(null);
                    setTo(event.target.value);
                  }}
                />
              </Field>
            </>
          ) : null}
          {(response?.filterOptions ?? []).map((filter) => (
            <Field key={filter.key} label={filter.label} htmlFor={`report-filter-${filter.key}`}>
              <Select
                id={`report-filter-${filter.key}`}
                value={filters[filter.key] ?? filter.defaultValue}
                onChange={(event) => changeFilter(filter.key, event.target.value)}
              >
                {filter.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
          ))}
          <label className="flex items-center gap-2 pb-2 text-[12.5px] text-ink-2">
            <input
              type="checkbox"
              className="h-4 w-4"
              checked={compare}
              onChange={(event) => {
                setDrillRow(null);
                setCompare(event.target.checked);
              }}
            />
            {t("reports.compare")}
          </label>
        </div>
        {customIncomplete ? <p className="mt-2 text-[12px] text-[var(--bad)]">{t("reports.customMissing")}</p> : null}
      </Card>

      <Card className="mb-4">
        <SectionTitle title={t("reports.saved.title")} hint={t("reports.saved.empty")} />
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label={t("reports.saved.name")} htmlFor="saved-filter-name" className="min-w-[200px] flex-1">
            <Input
              id="saved-filter-name"
              value={viewName}
              maxLength={60}
              placeholder={t("reports.saved.placeholder")}
              onChange={(event) => setViewName(event.target.value)}
            />
          </Field>
          <Button size="sm" variant="primary" onClick={() => void saveView()} disabled={savingView || !viewName.trim()}>
            {t("reports.saved.save")}
          </Button>
        </div>
        {views.length > 0 ? (
          <ul className="mt-3 flex flex-wrap gap-2">
            {views.map((view) => (
              <li
                key={view.id}
                className="inline-flex items-center gap-1 rounded-full border border-line bg-[var(--surface-2)] py-1 pe-1 ps-3 text-[12px]"
              >
                <button
                  type="button"
                  className="font-medium text-ink hover:text-[var(--accent-soft-ink)]"
                  aria-label={t("reports.saved.apply", { name: view.name })}
                  onClick={() => applyView(view)}
                >
                  {view.name}
                </button>
                <button
                  type="button"
                  className="icon-btn h-6 w-6"
                  aria-label={t("reports.saved.delete", { name: view.name })}
                  onClick={() => void deleteView(view)}
                >
                  <X className="h-3 w-3" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>

      {error ? (
        <Card>
          <p role="alert" className="text-[13px] font-medium text-[var(--bad)]">
            {error}
          </p>
        </Card>
      ) : null}

      {!error && !report && loading ? (
        <Card className="text-center text-[13px] text-muted">{t("reports.loading")}</Card>
      ) : null}

      {report && period ? (
        <div data-testid="report-result">
          <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted">
            <span className="font-medium text-ink">{period.label}</span>
            <span>
              {period.from} – {period.to}
            </span>
            <span>·</span>
            <span>{report.currency}</span>
            <span>·</span>
            <span className="break-all">
              {t("reports.generated", {
                time: new Date(report.generatedAt).toLocaleString(undefined, { timeZone: report.timezone }),
                timezone: report.timezone,
              })}
            </span>
            {loading ? <span>· {t("common.loading")}</span> : null}
          </div>

          <Card pad={false} className="overflow-hidden">
            {report.rows.length === 0 ? (
              <EmptyState icon={FileText} title={t("reports.noRows")} body={`${period.from} – ${period.to}`} />
            ) : (
              <>
                {/* Phones get one card per row so no column is cut off. */}
                <ul className="divide-y divide-[var(--line)] lg:hidden" data-testid="report-cards">
                  {report.rows.map((row, rowIndex) => {
                    const first = row[0];
                    return (
                      <li key={`${row[0]?.text ?? rowIndex}-${rowIndex}`} className="px-4 py-3">
                        <div className="text-[13px] font-semibold text-ink">
                          {response?.drillDown && first?.text ? (
                            <button
                              type="button"
                              className="text-start text-[var(--accent-soft-ink)] underline decoration-dotted underline-offset-2"
                              aria-label={t("reports.drill.select", { row: first.text })}
                              onClick={() => setDrillRow(first.text)}
                            >
                              {first.text}
                            </button>
                          ) : (
                            first?.text || "—"
                          )}
                        </div>
                        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5">
                          {report.columns.slice(1).map((column, index) => {
                            const cell = row[index + 1];
                            if (!cell || !cell.text) return null;
                            return (
                              <div key={column.key}>
                                <dt className="text-[10.5px] font-medium uppercase tracking-[0.04em] text-muted">
                                  {column.label}
                                </dt>
                                <dd className="tnum text-[12.5px] text-ink">{cell.text}</dd>
                              </div>
                            );
                          })}
                        </dl>
                      </li>
                    );
                  })}
                </ul>
                {report.totals.some((cell) => cell.text.trim() !== "") ? (
                  <div className="border-t border-line bg-[var(--surface-2)] px-4 py-3 lg:hidden">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted">
                      {t("reports.total")}
                    </div>
                    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5">
                      {report.columns.map((column, index) => {
                        const cell = report.totals[index];
                        if (!cell || !cell.text) return null;
                        return (
                          <div key={column.key}>
                            <dt className="text-[10.5px] font-medium text-muted">{column.label}</dt>
                            <dd className="tnum text-[12.5px] font-semibold text-ink">{cell.text}</dd>
                          </div>
                        );
                      })}
                    </dl>
                  </div>
                ) : null}

                <div className="hidden overflow-x-auto lg:block" data-testid="report-table">
                  <table className="w-full min-w-[720px] text-[12.5px]">
                    <thead>
                      <tr className="border-b border-line text-[11px] uppercase tracking-[0.05em] text-muted">
                        {report.columns.map((column) => (
                          <th
                            key={column.key}
                            scope="col"
                            className={cellClass(column, column.align === "right" ? "px-3 py-3 font-medium" : "px-4 py-3 font-medium")}
                          >
                            {column.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {report.rows.map((row, rowIndex) => (
                        <tr key={`${row[0]?.text ?? rowIndex}-${rowIndex}`} className="border-b border-line last:border-0">
                          {row.map((cell, columnIndex) => {
                            const column = report.columns[columnIndex]!;
                            return (
                              <td
                                key={column.key}
                                className={cellClass(
                                  column,
                                  column.align === "right" ? "px-3 py-2.5 text-ink" : "px-4 py-2.5 text-ink-2",
                                )}
                              >
                                {columnIndex === 0 && response?.drillDown && cell.text ? (
                                  <button
                                    type="button"
                                    className="text-start font-medium text-[var(--accent-soft-ink)] underline decoration-dotted underline-offset-2"
                                    aria-label={t("reports.drill.select", { row: cell.text })}
                                    onClick={() => setDrillRow(cell.text)}
                                  >
                                    {cell.text}
                                  </button>
                                ) : (
                                  cell.text || "—"
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                    {report.totals.some((cell) => cell.text.trim() !== "") ? (
                      <tfoot>
                        <tr className="border-t border-line bg-[var(--surface-2)] font-semibold">
                          {report.totals.map((cell, columnIndex) => {
                            const column = report.columns[columnIndex]!;
                            return (
                              <td
                                key={column.key}
                                className={cellClass(
                                  column,
                                  column.align === "right" ? "px-3 py-3 text-ink" : "px-4 py-3 text-ink",
                                )}
                              >
                                {columnIndex === 0 ? cell.text || t("reports.total") : cell.text}
                              </td>
                            );
                          })}
                        </tr>
                      </tfoot>
                    ) : null}
                  </table>
                </div>
              </>
            )}
          </Card>

          {report.notes.length > 0 ? (
            <Card className="mt-4">
              <SectionTitle title={t("reports.notes")} />
              <ul className="mt-2 list-disc space-y-1 ps-5 text-[12px] leading-relaxed text-muted">
                {report.notes.map((note, index) => (
                  <li key={index}>{note}</li>
                ))}
              </ul>
            </Card>
          ) : null}

          {report.comparison ? (
            <Card className="mt-4" data-testid="report-comparison">
              <SectionTitle
                title={t("reports.compareTitle")}
                hint={`${report.comparison.period.from} – ${report.comparison.period.to}. ${t("reports.compareHint")}`}
              />
              <dl className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {report.columns.map((column, index) => {
                  const cell = report.comparison!.totals[index];
                  if (!cell || !cell.text) return null;
                  return (
                    <div key={column.key} className="rounded-[10px] border border-line px-3 py-2">
                      <dt className="text-[11px] font-medium text-muted">{column.label}</dt>
                      <dd className="tnum mt-0.5 text-[13px] font-semibold text-ink">{cell.text}</dd>
                    </div>
                  );
                })}
              </dl>
            </Card>
          ) : null}
        </div>
      ) : null}

      {drillRow ? (
        <Card className="mt-4" data-testid="drilldown-panel">
          <div className="flex items-start justify-between gap-3">
            <SectionTitle title={t("reports.drill.title", { row: drillRow })} />
            <button
              type="button"
              className="icon-btn h-7 w-7"
              aria-label={t("reports.drill.close")}
              onClick={() => setDrillRow(null)}
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
          {drillLoading ? (
            <p className="mt-3 text-[12.5px] text-muted">{t("reports.drill.loading")}</p>
          ) : drillError ? (
            <p role="alert" className="mt-3 text-[12.5px] font-medium text-[var(--bad)]">
              {drillError}
            </p>
          ) : !drill || drill.documents.length === 0 ? (
            <p className="mt-3 text-[12.5px] text-muted">{t("reports.drill.empty")}</p>
          ) : (
            <>
              <ul className="mt-3 divide-y divide-[var(--line)] rounded-[10px] border border-line lg:hidden">
                {drill.documents.map((doc) => (
                  <li key={`${doc.kind}-${doc.id}`} className="px-3 py-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-medium text-ink">
                          {doc.href ? (
                            <Link href={doc.href} className="text-[var(--accent-soft-ink)] underline underline-offset-2">
                              {doc.number || t(`reports.doc.${doc.kind}`)}
                            </Link>
                          ) : (
                            doc.number || t(`reports.doc.${doc.kind}`)
                          )}
                        </div>
                        <div className="text-[11px] text-muted">
                          {t(`reports.doc.${doc.kind}`)} · {doc.date}
                          {doc.dueDate ? ` · ${t("reports.doc.due")} ${doc.dueDate}` : ""}
                        </div>
                        {doc.party ? <div className="text-[11px] text-muted">{doc.party}</div> : null}
                      </div>
                      <div className="tnum shrink-0 text-[12.5px] font-semibold text-ink">{doc.amountLabel}</div>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="mt-3 hidden overflow-x-auto rounded-[10px] border border-line lg:block">
                <table className="w-full min-w-[560px] text-[12.5px]">
                  <thead>
                    <tr className="border-b border-line bg-[var(--surface-2)] text-[11px] uppercase tracking-[0.05em] text-muted">
                      <th scope="col" className="px-3 py-2 text-start font-medium">{t("reports.doc.number")}</th>
                      <th scope="col" className="px-3 py-2 text-start font-medium">{t("reports.doc.kind")}</th>
                      <th scope="col" className="px-3 py-2 text-start font-medium">{t("reports.doc.date")}</th>
                      <th scope="col" className="px-3 py-2 text-start font-medium">{t("reports.doc.due")}</th>
                      <th scope="col" className="px-3 py-2 text-start font-medium">{t("reports.doc.party")}</th>
                      <th scope="col" className="px-3 py-2 text-end font-medium">{t("reports.doc.amount")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {drill.documents.map((doc) => (
                      <tr key={`${doc.kind}-${doc.id}`} className="border-b border-line last:border-0">
                        <td className="px-3 py-2 font-medium text-ink">
                          {doc.href ? (
                            <Link href={doc.href} className="text-[var(--accent-soft-ink)] underline underline-offset-2">
                              {doc.number || t(`reports.doc.${doc.kind}`)}
                            </Link>
                          ) : (
                            doc.number || t(`reports.doc.${doc.kind}`)
                          )}
                        </td>
                        <td className="px-3 py-2 text-ink-2">{t(`reports.doc.${doc.kind}`)}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-ink-2">{doc.date}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-ink-2">{doc.dueDate ?? "—"}</td>
                        <td className="px-3 py-2 text-ink-2">{doc.party}</td>
                        <td className="tnum whitespace-nowrap px-3 py-2 text-end font-medium text-ink">{doc.amountLabel}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-end text-[12.5px] font-semibold text-ink">
                {t("reports.drill.total")}: <span className="tnum">{drill.totalLabel}</span>
              </p>
            </>
          )}
        </Card>
      ) : null}
    </div>
  );
}
