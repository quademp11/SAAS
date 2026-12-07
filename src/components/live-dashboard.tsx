"use client";

/**
 * The dashboard for a real, completed business. The prototype screens (invoices,
 * stock, reports) are still mock data, so showing them next to a real
 * checklist with a different business name was confusing; a signed-in user with
 * a business gets this instead, and signed-out visitors keep the prototype.
 */

import Link from "next/link";
import { UserPlus, Package, Receipt, ArrowRight } from "lucide-react";
import { Button, Card, PageHeader, SectionTitle } from "@/components/ui";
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

export function LiveDashboard({ business }: { business: LiveBusiness }) {
  const daysLeft = business.trialEndsAt
    ? Math.max(0, Math.ceil((new Date(business.trialEndsAt).getTime() - Date.now()) / (24 * 60 * 60 * 1000)))
    : 0;
  const tradeKey = INDUSTRY_LABEL_KEYS[business.industry as keyof typeof INDUSTRY_LABEL_KEYS] ?? "template.other.label";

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
