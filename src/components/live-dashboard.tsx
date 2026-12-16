"use client";

/**
 * The dashboard for a real, completed business.
 *
 * Every figure comes from the dashboard API, which builds them from the same
 * report functions as the report screens.
 */

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { ArrowRight, BarChart3, Package, Receipt, UserPlus } from "lucide-react";
import { Badge, Button, Card, EmptyState, PageHeader, SectionTitle, Stat } from "@/components/ui";
import { SetupPanel } from "@/components/setup-panel";
import { INDUSTRY_LABEL_KEYS, t } from "@/lib/i18n";

export type LiveBusiness = {
  id: string;
  name: string;
  currency: string;
  industry: string;
  trialEndsAt: string | null;
  fiscalYearStartMonth: number;
  taxInclusive: boolean;
};

type DashboardAccount = {
  code: string;
  name: string;
  balanceMinor: string;
  balanceLabel: string;
};

type DashboardData = {
  businessName: string;
  currency: string;
  timezone: string;
  today: string;
  generatedAt: string;
  financeVisible: boolean;
  empty: boolean;
  salesToday: {
    invoices: number;
    netAfterCreditsMinor: string;
    netAfterCreditsLabel: string;
    from: string;
    to: string;
  };
  salesThisMonth: {
    invoices: number;
    netAfterCreditsMinor: string;
    netAfterCreditsLabel: string;
    from: string;
    to: string;
  };
  receivables: {
    totalMinor: string;
    totalLabel: string;
    overdueMinor: string;
    overdueLabel: string;
  };
  cashAndBank: { totalMinor: string; totalLabel: string; accounts: DashboardAccount[] } | null;
  expensesThisMonth: { totalMinor: string; totalLabel: string; from: string; to: string } | null;
  overdueInvoices: { count: number; totalMinor: string; totalLabel: string };
  jobStatus: { failed: number; due: number; message: string } | null;
  restrictedNote: string | null;
};

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function MetricLink({ href, reportName, children }: { href: string; reportName: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="block rounded-[14px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
    >
      {children}
      <span className="sr-only">{t("dashboard.metrics.viewReport", { report: reportName })}</span>
    </Link>
  );
}

function invoiceCount(count: number): string {
  if (count === 0) return t("dashboard.metrics.invoiceCountNone");
  if (count === 1) return t("dashboard.metrics.invoiceCountOne");
  return t("dashboard.metrics.invoiceCountMany", { count });
}

function jobMessage(status: { failed: number; due: number }): string {
  if (status.failed > 0 && status.due > 0) {
    return t("dashboard.job.both", { failed: status.failed, due: status.due });
  }
  if (status.failed > 0) {
    return status.failed === 1
      ? t("dashboard.job.failedOne")
      : t("dashboard.job.failedMany", { count: status.failed });
  }
  return status.due === 1 ? t("dashboard.job.dueOne") : t("dashboard.job.dueMany", { count: status.due });
}

export function LiveDashboard({ business }: { business: LiveBusiness }) {
  const daysLeft = business.trialEndsAt
    ? Math.max(0, Math.ceil((new Date(business.trialEndsAt).getTime() - Date.now()) / (24 * 60 * 60 * 1000)))
    : 0;
  const tradeKey = INDUSTRY_LABEL_KEYS[business.industry as keyof typeof INDUSTRY_LABEL_KEYS] ?? "template.other.label";

  const [data, setData] = useState<DashboardData | null>(null);
  const [figuresLoading, setFiguresLoading] = useState(true);
  const [figuresError, setFiguresError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setFiguresLoading(true);
    setFiguresError("");
    (async () => {
      try {
        const response = await fetch(`/api/businesses/${business.id}/dashboard`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const body = (await response.json()) as { dashboard?: DashboardData };
        if (!cancelled && body.dashboard) {
          setData(body.dashboard);
          setFiguresLoading(false);
        }
      } catch {
        if (controller.signal.aborted) return;
        setFiguresLoading(false);
        setFiguresError(t("dashboard.metrics.error"));
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [business.id, reloadKey]);

  return (
    <>
      <PageHeader
        eyebrow={t("dashboard.eyebrow")}
        title={t("dashboard.title")}
        subtitle={t("dashboard.subtitle", { business: business.name })}
        actions={
          <>
            <Link href="/customers">
              <Button icon={UserPlus}>{t("dashboard.addCustomer")}</Button>
            </Link>
            <Link href="/products">
              <Button icon={Package}>{t("dashboard.addProduct")}</Button>
            </Link>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-[14px] border border-line bg-[linear-gradient(100deg,var(--accent-soft),transparent_70%)] px-4 py-3">
        <p className="min-w-0 flex-1 text-[12.5px] text-ink-2">
          <span className="font-semibold text-ink">
            {business.trialEndsAt ? t("dashboard.trial", { days: daysLeft }) : t("dashboard.trialEnded")}
          </span>{" "}
          {t("dashboard.trialBody")}
        </p>
        <Link href="/pricing" className="text-[12px] font-semibold text-[var(--accent-soft-ink)] hover:opacity-75">
          {t("dashboard.choosePlan")} <ArrowRight className="inline h-3 w-3" aria-hidden />
        </Link>
      </div>

      {figuresLoading && !data ? (
        <Card className="mb-4 text-center text-[13px] text-muted" data-testid="dashboard-loading">
          {t("dashboard.metrics.loading")}
        </Card>
      ) : null}

      {figuresError ? (
        <Card className="mb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="alert" className="text-[13px] font-medium text-[var(--bad)]">
              {figuresError}
            </p>
            <Button size="sm" onClick={() => setReloadKey((key) => key + 1)}>
              {t("common.retry")}
            </Button>
          </div>
        </Card>
      ) : null}

      {data ? (
        <div data-testid="dashboard-figures" className="mb-4">
          {data.jobStatus && (data.jobStatus.failed > 0 || data.jobStatus.due > 0) ? (
            <Card className="mb-4 border-[color-mix(in_oklab,var(--warn)_35%,var(--line))]" data-testid="job-warning">
              <div role="status" className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-3">
                <Badge tone="warn" className="self-start">{t("dashboard.jobWarning")}</Badge>
                <p className="min-w-0 flex-1 text-[12.5px] text-ink">{jobMessage(data.jobStatus)}</p>
                <Link
                  href="/expenses"
                  className="self-start whitespace-nowrap text-[12px] font-semibold text-[var(--accent-soft-ink)] hover:opacity-75"
                >
                  {t("nav.expenses")} <ArrowRight className="inline h-3 w-3" aria-hidden />
                </Link>
              </div>
            </Card>
          ) : null}

          {data.empty ? (
            <Card data-testid="dashboard-empty">
              <EmptyState
                icon={BarChart3}
                title={t("dashboard.emptyReportTitle")}
                body={t("dashboard.emptyReportBody")}
                action={
                  <div className="flex flex-wrap justify-center gap-2">
                    <Link href="/sales/new" className="btn btn-primary btn-sm">
                      {t("dashboard.newInvoice")}
                    </Link>
                    <Link href="/expenses" className="btn btn-ghost btn-sm">
                      {t("nav.expenses")}
                    </Link>
                  </div>
                }
              />
            </Card>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="dashboard-metrics">
              <MetricLink href="/reports/sales_summary" reportName={t("reports.nav.sales_summary")}>
                <Stat
                  label={t("dashboard.metrics.todaySales")}
                  value={data.salesToday.netAfterCreditsLabel}
                  footer={`${t("dashboard.metrics.period", { from: data.salesToday.from, to: data.salesToday.to })} · ${invoiceCount(data.salesToday.invoices)}`}
                />
              </MetricLink>
              <MetricLink href="/reports/sales_summary" reportName={t("reports.nav.sales_summary")}>
                <Stat
                  label={t("dashboard.metrics.thisMonthSales")}
                  value={data.salesThisMonth.netAfterCreditsLabel}
                  footer={`${t("dashboard.metrics.period", { from: data.salesThisMonth.from, to: data.salesThisMonth.to })} · ${invoiceCount(data.salesThisMonth.invoices)}`}
                />
              </MetricLink>
              <MetricLink href="/reports/receivables_ageing" reportName={t("reports.nav.receivables_ageing")}>
                <Stat
                  label={t("dashboard.metrics.receivables")}
                  value={data.receivables.totalLabel}
                  footer={t("dashboard.metrics.overdueReceivables", { amount: data.receivables.overdueLabel })}
                />
              </MetricLink>
              <MetricLink href="/reports/overdue_invoices" reportName={t("reports.nav.overdue_invoices")}>
                <Stat
                  label={t("dashboard.metrics.overdueInvoices")}
                  value={data.overdueInvoices.totalLabel}
                  footer={
                    data.overdueInvoices.count > 0
                      ? t("dashboard.metrics.overdueCount", { count: data.overdueInvoices.count })
                      : t("dashboard.metrics.overdueCountNone")
                  }
                />
              </MetricLink>
              {data.financeVisible && data.cashAndBank ? (
                <MetricLink href="/reports/account_balances" reportName={t("reports.nav.account_balances")}>
                  <Stat
                    label={t("dashboard.metrics.cashAndBank")}
                    value={data.cashAndBank.totalLabel}
                    footer={
                      data.cashAndBank.accounts.length > 0
                        ? data.cashAndBank.accounts
                            .map((account) => `${account.name} ${account.balanceLabel}`)
                            .join(" · ")
                        : t("dashboard.metrics.cashNone")
                    }
                  />
                </MetricLink>
              ) : null}
              {data.financeVisible && data.expensesThisMonth ? (
                <MetricLink href="/reports/expense_summary" reportName={t("reports.nav.expense_summary")}>
                  <Stat
                    label={t("dashboard.metrics.expensesMonth")}
                    value={data.expensesThisMonth.totalLabel}
                    footer={t("dashboard.metrics.period", {
                      from: data.expensesThisMonth.from,
                      to: data.expensesThisMonth.to,
                    })}
                  />
                </MetricLink>
              ) : null}
            </div>
          )}

          {!data.financeVisible ? (
            <Card data-testid="restricted-note">
              <p className="text-[12.5px] text-muted">{t("dashboard.restricted")}</p>
            </Card>
          ) : null}
        </div>
      ) : null}

      <SetupPanel />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Quick href="/customers" icon={UserPlus} label={t("dashboard.addCustomer")} hint={t("checklist.addCustomerHint")} />
        <Quick href="/products" icon={Package} label={t("dashboard.addProduct")} hint={t("checklist.addProductHint")} />
        <Quick href="/sales/new" icon={Receipt} label={t("dashboard.newInvoice")} hint={t("checklist.createInvoiceHint")} />
        <Quick href="/account" icon={UserPlus} label={t("dashboard.invite")} hint={t("checklist.inviteStaffHint")} />
      </div>

      <Card>
        <SectionTitle title={t("dashboard.yourSetup")} hint={t("dashboard.title")} />
        <dl className="mt-4 grid gap-3 text-[12px] sm:grid-cols-3">
          <div>
            <dt className="text-muted">{t("dashboard.industry")}</dt>
            <dd className="mt-0.5 font-medium text-ink">{t(tradeKey)}</dd>
          </div>
          <div>
            <dt className="text-muted">{t("dashboard.tax")}</dt>
            <dd className="mt-0.5 font-medium text-ink">
              {business.taxInclusive ? t("onboarding.money.inclusive") : t("onboarding.money.exclusive")}
            </dd>
          </div>
          <div>
            <dt className="text-muted">{t("dashboard.fiscalYear")}</dt>
            <dd className="mt-0.5 font-medium text-ink">{MONTHS[business.fiscalYearStartMonth - 1] ?? ""}</dd>
          </div>
        </dl>
      </Card>
    </>
  );
}

function Quick({
  href,
  icon: Icon,
  label,
  hint,
}: {
  href: string;
  icon: typeof UserPlus;
  label: string;
  hint: string;
}) {
  return (
    <Link href={href} className="card card-hover flex flex-col gap-1.5 p-3.5">
      <Icon className="h-4 w-4 text-[var(--accent-soft-ink)]" aria-hidden />
      <span className="text-[12px] font-semibold text-ink">{label}</span>
      <span className="text-[10.5px] text-muted">{hint}</span>
    </Link>
  );
}
