"use client";

import { ChevronRight, Download, FileSpreadsheet, Save, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { GroupedBars } from "@/components/charts";
import { Badge, Button, Card, PageHeader, Segmented, SectionTitle, Switch, toast } from "@/components/ui";
import { expenseByMonth, monthLabels, report, revenueByMonth } from "@/lib/data";
import { money, percent } from "@/lib/money";

const periods = [
  { value: "nov", label: "Nov 2026" },
  { value: "oct", label: "Oct 2026" },
  { value: "sep", label: "Sep 2026" },
] as const;

const datasets = {
  nov: {
    label: "1–30 November 2026",
    revenue: 8_425_000,
    costOfSales: 5_210_000,
    expenses: 2_164_000,
    generated: "1 Dec 2026, 9:42 PM GST",
  },
  oct: {
    label: "1–31 October 2026",
    revenue: 7_650_000,
    costOfSales: 4_700_000,
    expenses: 2_090_000,
    generated: "1 Dec 2026, 9:42 PM GST",
  },
  sep: {
    label: "1–30 September 2026",
    revenue: 7_180_000,
    costOfSales: 4_450_000,
    expenses: 2_060_000,
    generated: "1 Dec 2026, 9:42 PM GST",
  },
};

export default function ReportsPage() {
  const [period, setPeriod] = useState<"nov" | "oct" | "sep">("nov");
  const [compare, setCompare] = useState(true);

  const data = datasets[period];
  const gross = data.revenue - data.costOfSales;
  const net = gross - data.expenses;
  const ratio = data.revenue / report.revenue;

  const rows = useMemo(
    () =>
      report.breakdown.map((row) => {
        const revenue = Math.round(row.revenue * ratio);
        const cost = Math.round(row.cost * ratio);
        return { ...row, revenue, cost, margin: (revenue - cost) / revenue };
      }),
    [ratio],
  );

  const currentIndex = period === "nov" ? 5 : period === "oct" ? 4 : 3;

  return (
    <>
      <PageHeader
        eyebrow="Reports"
        title="Profit & loss"
        subtitle="Revenue, cost of sales and expenses for the selected period, on a cash basis."
        actions={
          <>
            <Button icon={FileSpreadsheet} onClick={() => toast("Excel workbook generated")} className="hidden sm:inline-flex">
              Excel
            </Button>
            <Button icon={Download} onClick={() => toast("PDF report generated")}>
              Export PDF
            </Button>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <Segmented options={periods.map((entry) => ({ value: entry.value, label: entry.label }))} value={period} onChange={setPeriod} />
          <span className="hidden text-[11.5px] text-muted sm:inline">{data.label}</span>
        </div>
        <label className="flex items-center gap-2 text-[12px] text-ink-2">
          Compare to previous period
          <Switch checked={compare} onChange={setCompare} label="Compare to previous period" />
        </label>
      </div>

      <Card pad={false} className="mb-4 overflow-hidden">
        <div className="grid grid-cols-2 divide-x divide-y divide-[var(--line)] sm:grid-cols-5 sm:divide-y-0">
          <div className="p-4">
            <div className="text-[11.5px] text-muted">Revenue</div>
            <div className="tnum mt-1.5 text-[19px] font-semibold tracking-[-0.03em] text-ink">
              {money(data.revenue, { whole: true })}
            </div>
            {compare ? <div className="mt-1 text-[10.5px] text-[var(--good)]">+{percent(0.124, 1)} vs previous</div> : null}
          </div>
          <div className="p-4">
            <div className="text-[11.5px] text-muted">Cost of sales</div>
            <div className="tnum mt-1.5 text-[19px] font-semibold tracking-[-0.03em] text-ink">
              {money(data.costOfSales, { whole: true })}
            </div>
            {compare ? <div className="mt-1 text-[10.5px] text-muted">61.8% of revenue</div> : null}
          </div>
          <div className="p-4">
            <div className="text-[11.5px] text-muted">Gross profit</div>
            <div className="tnum mt-1.5 text-[19px] font-semibold tracking-[-0.03em] text-ink">
              {money(gross, { whole: true })}
            </div>
            {compare ? <div className="mt-1 text-[10.5px] text-muted">{percent(gross / data.revenue, 1)} margin</div> : null}
          </div>
          <div className="p-4">
            <div className="text-[11.5px] text-muted">Expenses</div>
            <div className="tnum mt-1.5 text-[19px] font-semibold tracking-[-0.03em] text-ink">
              {money(data.expenses, { whole: true })}
            </div>
            {compare ? <div className="mt-1 text-[10.5px] text-[var(--bad)]">+4.2% vs previous</div> : null}
          </div>
          <div className="col-span-2 bg-[var(--surface-2)] p-4 sm:col-span-1">
            <div className="text-[11.5px] font-medium text-ink-2">Net profit</div>
            <div className="tnum mt-1.5 text-[19px] font-semibold tracking-[-0.03em] text-ink">
              {money(net, { whole: true })}
            </div>
            {compare ? <div className="mt-1 text-[10.5px] text-muted">{percent(net / data.revenue, 1)} net margin</div> : null}
          </div>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[1.65fr_1fr]">
        <div className="space-y-4">
          <Card>
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
              <div>
                <SectionTitle title="Revenue against expenses" hint="Last six months, cash basis" />
                <div className="mt-3 flex items-center gap-4">
                  <span className="flex items-center gap-1.5 text-[11.5px] text-ink-2">
                    <span className="h-2 w-2 rounded-full bg-[var(--chart-1)]" /> Revenue
                  </span>
                  <span className="flex items-center gap-1.5 text-[11.5px] text-ink-2">
                    <span className="h-2 w-2 rounded-full bg-[var(--chart-3)] opacity-70" /> Expenses
                  </span>
                </div>
              </div>
              <Badge tone="good" dot>
                Profitable every month
              </Badge>
            </div>
            <GroupedBars
              labels={monthLabels}
              primary={revenueByMonth}
              secondary={expenseByMonth}
            />
          </Card>

          <Card pad={false} className="overflow-hidden">
            <div className="flex items-center justify-between px-5 pb-3 pt-5">
              <SectionTitle title="Where the money came from" hint="Grouped by product category" />
              <button className="text-[11.5px] font-semibold text-[var(--accent-soft-ink)] hover:opacity-75" onClick={() => toast("Drill-through opens the invoice list")}>
                Drill through
              </button>
            </div>
            <div className="table-wrap" tabIndex={0} role="region" aria-label="Revenue by category">
              <table className="table">
                <thead>
                  <tr>
                    <th>Category</th>
                    <th className="num">Revenue</th>
                    <th className="num hidden sm:table-cell">Cost</th>
                    <th className="num">Gross</th>
                    <th className="num">Margin</th>
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.label}>
                      <td className="strong">{row.label}</td>
                      <td className="num tnum">{money(row.revenue, { whole: true })}</td>
                      <td className="num tnum hidden sm:table-cell">{money(row.cost, { whole: true })}</td>
                      <td className="num tnum">{money(row.revenue - row.cost, { whole: true })}</td>
                      <td className="num tnum">{percent(row.margin, 1)}</td>
                      <td>
                        <ChevronRight className="h-3.5 w-3.5 text-muted" aria-hidden />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-[var(--surface-2)]">
                    <td className="strong text-[12px]">Total</td>
                    <td className="num tnum font-semibold text-ink">{money(data.revenue, { whole: true })}</td>
                    <td className="num tnum hidden sm:table-cell">{money(data.costOfSales, { whole: true })}</td>
                    <td className="num tnum font-semibold text-ink">{money(gross, { whole: true })}</td>
                    <td className="num tnum font-semibold text-ink">{percent(gross / data.revenue, 1)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
            <div className="border-t border-line px-5 py-3 text-[10.5px] leading-relaxed text-muted">
              Cash basis, not accrual. Generated {data.generated}. This is a management report, not a tax filing or
              financial advice.
            </div>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <div className="flex items-center gap-2">
              <span className="grid h-8 w-8 place-items-center rounded-[9px] bg-[var(--accent-soft)] text-[var(--accent-soft-ink)]">
                <Sparkles className="h-4 w-4" aria-hidden />
              </span>
              <div>
                <h2 className="text-[13px] font-semibold text-ink">Build your own report</h2>
                <p className="text-[11px] text-muted">No SQL. Pick a dataset, rows and values.</p>
              </div>
            </div>
            <div className="mt-4 space-y-3">
              <div>
                <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted">Dataset</div>
                <div className="flex items-center justify-between rounded-[9px] border border-line px-2.5 py-2 text-[12px]">
                  <span className="text-ink">Invoice lines</span>
                  <ChevronRight className="h-3.5 w-3.5 text-muted" aria-hidden />
                </div>
              </div>
              <div>
                <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted">Rows</div>
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone="accent">Category</Badge>
                  <Badge>+ Add</Badge>
                </div>
              </div>
              <div>
                <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted">Values</div>
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone="neutral">Revenue</Badge>
                  <Badge tone="neutral">Cost</Badge>
                  <Badge>+ Add</Badge>
                </div>
              </div>
            </div>
            <div className="mt-4 flex gap-2">
              <Button size="sm" block icon={Save} onClick={() => toast("Saved as “Category margin”, shared with the team")}>
                Save view
              </Button>
              <Button size="sm" variant="primary" block onClick={() => toast("Preview updated")}>
                Preview
              </Button>
            </div>
          </Card>

          <Card>
            <SectionTitle title="Expenses in this period" hint="By category" />
            <ul className="mt-3 space-y-2.5">
              {report.expenseBreakdown.map((item) => (
                <li key={item.label} className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="text-ink-2">{item.label}</span>
                  <span className="tnum font-medium text-ink">{money(Math.round(item.value * ratio), { whole: true })}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex items-center justify-between border-t border-line pt-3 text-[12px]">
              <span className="font-medium text-ink">Total expenses</span>
              <span className="tnum font-semibold text-ink">{money(data.expenses, { whole: true })}</span>
            </div>
          </Card>

          <Card className="bg-[var(--surface-2)]">
            <SectionTitle title="About this report" hint="How the numbers are built" />
            <p className="mt-2 text-[11.5px] leading-relaxed text-ink-2">
              Every figure comes from the double-entry journal, not from a second calculation. Revenue is recognised
              when an invoice is issued; cost of sales uses the weighted-average cost at the time of sale.
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Badge tone="neutral">Cash basis</Badge>
              <Badge tone="neutral">AED</Badge>
              <Badge tone="neutral">No e-invoicing</Badge>
            </div>
            <div className="mt-3 text-[10.5px] text-muted">Highlighted month: {monthLabels[currentIndex]} 2026</div>
          </Card>
        </div>
      </div>
    </>
  );
}
