"use client";

import Link from "next/link";
import {
  ArrowRight,
  ChevronRight,
  Download,
  Package,
  Plus,
  Receipt,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import { AreaChart, Donut, Sparkline } from "@/components/charts";
import { Badge, Button, Card, PageHeader, Progress, SectionTitle, Stat } from "@/components/ui";
import {
  attention,
  business,
  kpis,
  monthLabels,
  paymentMix,
  recentInvoices,
  revenueByMonth,
  expenseByMonth,
  salesSpark,
  receivableSpark,
  expenseSpark,
  cashSpark,
  topProducts,
} from "@/lib/data";
import { money, percent } from "@/lib/money";
import { LiveDashboard, type LiveBusiness } from "@/components/live-dashboard";
import { useEffect, useState } from "react";

const toneStyles: Record<string, string> = {
  bad: "var(--bad)",
  warn: "var(--warn)",
  info: "var(--info)",
};

export default function DashboardPage() {
  const live = useLiveBusiness();
  if (live) return <LiveDashboard business={live} />;
  return <PrototypeDashboard />;
}

/** The signed-in user's completed business, or null for the prototype screens. */
function useLiveBusiness(): LiveBusiness | null {
  const [business, setBusiness] = useState<LiveBusiness | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/onboarding", { cache: "no-store" });
        if (!response.ok) return;
        const body = (await response.json()) as {
          onboarding?: {
            business: LiveBusiness & { onboardingCompletedAt: string | null };
          } | null;
        };
        const found = body.onboarding?.business;
        if (!cancelled && found?.onboardingCompletedAt) setBusiness(found);
      } catch {
        // Signed out or offline: the prototype dashboard is the fallback.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return business;
}

function PrototypeDashboard() {
  return (
    <>
      <PageHeader
        eyebrow="Tuesday, 1 December 2026"
        title={`Good evening, ${business.owner.split(" ")[0]}`}
        subtitle="Here is how Marwa Trading is doing this month. Two things need your attention."
        actions={
          <>
            <Button icon={Download} className="hidden sm:inline-flex">
              Export
            </Button>
            <Link href="/sales/new">
              <Button variant="primary" icon={Plus}>
                New sale
              </Button>
            </Link>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-[14px] border border-line bg-[linear-gradient(100deg,var(--accent-soft),transparent_70%)] px-4 py-3">
        <span className="grid h-7 w-7 place-items-center rounded-full bg-[var(--surface)] text-[var(--accent-soft-ink)] shadow-sm">
          <Sparkles className="h-3.5 w-3.5" aria-hidden />
        </span>
        <p className="min-w-0 flex-1 text-[12.5px] text-ink-2">
          <span className="font-semibold text-ink">{business.trialDaysLeft} days left in your trial.</span> Every feature
          is on. No card needed yet.
        </p>
        <Link
          href="/pricing"
          className="text-[12px] font-semibold text-[var(--accent-soft-ink)] hover:opacity-75"
        >
          Choose a plan →
        </Link>
      </div>

      <section aria-label="Needs attention" className="mb-4 grid overflow-hidden rounded-[16px] border border-line bg-[var(--surface)] sm:grid-cols-3">
        {attention.map((item, index) => (
          <Link
            key={item.id}
            href={item.href}
            className={`group flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-[var(--surface-2)] ${
              index > 0 ? "border-t border-line sm:border-s sm:border-t-0" : ""
            }`}
          >
            <span
              className="mt-0.5 h-[7px] w-[7px] shrink-0 rounded-full"
              style={{ background: toneStyles[item.tone] ?? "var(--muted)" }}
            />
            <span className="min-w-0 flex-1">
              <span className="block text-[12.5px] font-semibold text-ink">{item.title}</span>
              <span className="block truncate text-[11.5px] text-muted">{item.detail}</span>
            </span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted transition-transform group-hover:translate-x-0.5" aria-hidden />
          </Link>
        ))}
      </section>

      <section className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4" aria-label="Key numbers">
        <Stat
          label="Sales this month"
          value={money(kpis.sales, { whole: true })}
          delta="+12.4%"
          good
          footer="vs AED 74,960"
        >
          <Sparkline data={salesSpark} tone="var(--chart-1)" />
        </Stat>
        <Stat
          label="Receivables"
          value={money(kpis.receivables, { whole: true })}
          delta="-3.1%"
          good
          footer="18 customers"
        >
          <Sparkline data={receivableSpark} tone="var(--chart-2)" />
        </Stat>
        <Stat
          label="Expenses"
          value={money(kpis.expenses, { whole: true })}
          delta="+4.2%"
          good={false}
          footer="Rent, salaries, utilities"
        >
          <Sparkline data={expenseSpark} tone="var(--chart-3)" />
        </Stat>
        <Stat
          label="Cash position"
          value={money(kpis.cash, { whole: true })}
          delta="+8.6%"
          good
          footer="Cash and bank"
        >
          <Sparkline data={cashSpark} tone="var(--good)" />
        </Stat>
      </section>

      <div className="mb-4 grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <Card>
          <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
            <div>
              <SectionTitle title="Sales vs expenses" hint="Last six months, all locations" />
              <div className="mt-3 flex items-center gap-4">
                <span className="flex items-center gap-1.5 text-[11.5px] text-ink-2">
                  <span className="h-2 w-2 rounded-full bg-[var(--chart-1)]" /> Sales
                </span>
                <span className="flex items-center gap-1.5 text-[11.5px] text-ink-2">
                  <span className="h-2 w-2 rounded-full bg-[var(--chart-3)] opacity-70" /> Expenses
                </span>
              </div>
            </div>
            <Link href="/reports" className="text-[12px] font-semibold text-[var(--accent-soft-ink)] hover:opacity-75">
              View report
            </Link>
          </div>
          <AreaChart labels={monthLabels} primary={revenueByMonth} secondary={expenseByMonth} />
        </Card>

        <Card>
          <SectionTitle title="How customers paid" hint="November, by value" />
          <div className="mt-6">
            <Donut
              data={paymentMix}
              centerLabel="November"
              centerValue={money(84_250_00, { compact: true })}
            />
          </div>
          <p className="mt-5 border-t border-line pt-3 text-[11.5px] leading-relaxed text-muted">
            46% of sales were card payments, up 6 points on October. On-account sales are the smallest share.
          </p>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-4">
        <Card pad={false} className="self-start overflow-hidden">
          <div className="flex items-center justify-between px-5 pb-3 pt-5">
            <SectionTitle title="Recent invoices" hint="Latest activity across all customers" />
            <Link href="/customers/c-1042" className="text-[12px] font-semibold text-[var(--accent-soft-ink)] hover:opacity-75">
              View all
            </Link>
          </div>
          <div className="table-wrap hidden sm:block" tabIndex={0} role="region" aria-label="Recent invoices">
            <table className="table">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Customer</th>
                  <th className="hidden sm:table-cell">Date</th>
                  <th className="num">Total</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {recentInvoices.map((invoice) => (
                  <tr key={invoice.id}>
                    <td className="strong tnum whitespace-nowrap">{invoice.id}</td>
                    <td>
                      <div className="flex items-center gap-2">
                        <span className="avatar h-6 w-6 text-[10px]">{invoice.initials}</span>
                        <span className="truncate">{invoice.customer}</span>
                      </div>
                    </td>
                    <td className="hidden whitespace-nowrap sm:table-cell">{invoice.date}</td>
                    <td className="num tnum">{money(invoice.total, { whole: true })}</td>
                    <td>
                      <Badge tone={invoice.tone} dot>
                        {invoice.status}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="sm:hidden">
            {recentInvoices.map((invoice) => (
              <div key={invoice.id} className="flex items-center gap-2.5 border-t border-line px-4 py-3 first:border-t-0">
                <span className="avatar h-7 w-7 text-[10px]">{invoice.initials}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] font-medium text-ink">{invoice.customer}</div>
                  <div className="text-[10.5px] text-muted">
                    {invoice.id} · {invoice.date}
                  </div>
                </div>
                <div className="shrink-0 text-end">
                  <div className="tnum text-[12px] font-semibold text-ink">{money(invoice.total, { whole: true })}</div>
                  <Badge tone={invoice.tone} dot>
                    {invoice.status}
                  </Badge>
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between border-t border-line px-5 py-3 text-[11.5px] text-muted">
            <span>Showing 5 of 142 invoices</span>
            <span className="tnum">AED 10,600 outstanding</span>
          </div>
        </Card>

        <div className="grid grid-cols-2 gap-3">
          <Link href="/sales/new" className="card card-hover flex flex-col gap-2 p-3.5">
            <Receipt className="h-4 w-4 text-[var(--accent-soft-ink)]" aria-hidden />
            <span className="text-[12px] font-semibold text-ink">Record a sale</span>
            <span className="text-[10.5px] text-muted">Three steps, under a minute</span>
          </Link>
          <Link href="/inventory" className="card card-hover flex flex-col gap-2 p-3.5">
            <Package className="h-4 w-4 text-[var(--accent-soft-ink)]" aria-hidden />
            <span className="text-[12px] font-semibold text-ink">Add stock</span>
            <span className="text-[10.5px] text-muted">Receive or adjust items</span>
          </Link>
        </div>
        </div>

        <div className="space-y-4">
          <Card>
            <SectionTitle title="Top products" hint="By revenue this month" />
            <ul className="mt-4 space-y-3.5">
              {topProducts.map((product, index) => (
                <li key={product.name}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2 text-[12.5px] text-ink-2">
                      <span className="tnum w-3 text-[11px] text-muted">{index + 1}</span>
                      <span className="truncate">{product.name}</span>
                    </span>
                    <span className="tnum shrink-0 text-[12px] font-medium text-ink">
                      {money(product.revenue, { whole: true })}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <Progress value={product.share} className="h-1 flex-1" />
                    <span className="tnum w-10 text-end text-[10.5px] text-muted">{percent(product.share)}</span>
                  </div>
                </li>
              ))}
            </ul>
          </Card>

          <Card className="bg-[linear-gradient(160deg,var(--surface),var(--surface-2))]">
            <div className="flex items-start gap-3">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] bg-[var(--warn-soft)] text-[var(--warn)]">
                <TriangleAlert className="h-4 w-4" aria-hidden />
              </span>
              <div>
                <h3 className="text-[12.5px] font-semibold text-ink">4 products need a look</h3>
                <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted">
                  Two are below reorder level, tea is out, and one dairy line expires this week.
                </p>
                <Link
                  href="/inventory"
                  className="mt-2.5 inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--accent-soft-ink)] hover:opacity-75"
                >
                  Review stock <ArrowRight className="h-3 w-3" aria-hidden />
                </Link>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
