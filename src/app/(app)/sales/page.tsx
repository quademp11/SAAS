"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Plus, Search, Settings2 } from "lucide-react";
import { Badge, Button, Card, Input } from "@/components/ui";
import { t } from "@/lib/i18n";
import { useActiveBusiness } from "@/lib/live-business";
import { api, statusTone, type InvoiceDto, type InvoiceStatus } from "@/lib/sales";

const FILTERS: (InvoiceStatus | "all")[] = [
  "all",
  "draft",
  "finalized",
  "partly_paid",
  "paid",
  "overdue",
  "credited",
  "voided",
];

export default function SalesPage() {
  const { business, loading } = useActiveBusiness();
  const [invoices, setInvoices] = useState<InvoiceDto[]>([]);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!business) return;
    let cancelled = false;
    (async () => {
      try {
        const body = await api<{ invoices: InvoiceDto[] }>(`/api/businesses/${business.id}/invoices`);
        if (!cancelled) setInvoices(body.invoices);
      } catch (caught) {
        if (!cancelled) setError(caught instanceof Error ? caught.message : String(caught));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [business]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return invoices.filter((invoice) => {
      if (filter !== "all" && invoice.status !== filter) return false;
      if (!needle) return true;
      return `${invoice.number ?? "draft"} ${invoice.customerName}`.toLowerCase().includes(needle);
    });
  }, [invoices, filter, query]);

  const canWrite = business ? ["owner", "admin", "manager", "sales"].includes(business.role) : false;
  const canManage = business ? ["owner", "admin"].includes(business.role) : false;

  return (
    <>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="display text-[26px] font-semibold tracking-[-0.028em] text-ink lg:text-[30px]">{t("sales.title")}</h1>
          <p className="mt-1 text-[12.5px] text-muted">{t("sales.subtitle")}</p>
        </div>
        <div className="flex items-center gap-2">
          {canManage ? (
            <Link
              href="/settings/invoices"
              className="inline-flex items-center gap-1.5 rounded-[9px] border border-line bg-[var(--surface)] px-3 py-2 text-[12.5px] font-medium text-ink hover:border-[var(--line-strong)]"
            >
              <Settings2 className="h-3.5 w-3.5" aria-hidden />
              {t("sales.settings.link")}
            </Link>
          ) : null}
          {canWrite ? (
            <Link
              href="/sales/new"
              className="inline-flex items-center gap-1.5 rounded-[9px] bg-[var(--accent)] px-3.5 py-2 text-[13px] font-semibold text-[var(--accent-ink)]"
            >
              <Plus className="h-4 w-4" aria-hidden />
              {t("sales.new")}
            </Link>
          ) : null}
        </div>
      </div>

      <Card pad={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="ps-9"
              placeholder={t("sales.search")}
              aria-label={t("sales.search")}
            />
          </div>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Status filter">
            {FILTERS.map((entry) => (
              <button
                key={entry}
                type="button"
                onClick={() => setFilter(entry)}
                aria-pressed={filter === entry}
                className={`rounded-full border px-2.5 py-1 text-[11.5px] font-medium ${
                  filter === entry
                    ? "border-transparent bg-[var(--accent)] text-[var(--accent-ink)]"
                    : "border-line text-ink-2 hover:border-[var(--line-strong)]"
                }`}
              >
                {entry === "all" ? t("sales.filter.all") : t(`sales.status.${entry}`)}
              </button>
            ))}
          </div>
        </div>

        {error ? <p className="p-4 text-[12.5px] text-[var(--bad)]">{error}</p> : null}
        {loading ? <p className="p-6 text-[12.5px] text-muted">{t("detail.loading")}</p> : null}

        {!loading && visible.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-[14px] font-semibold text-ink">{t("sales.empty")}</p>
            <p className="mx-auto mt-1 max-w-[380px] text-[12.5px] text-muted">{t("sales.emptyBody")}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>{t("sales.col.number")}</th>
                  <th>{t("sales.col.customer")}</th>
                  <th className="hidden sm:table-cell">{t("sales.col.issued")}</th>
                  <th className="num">{t("sales.col.total")}</th>
                  <th className="num">{t("sales.col.balance")}</th>
                  <th>{t("sales.col.status")}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((invoice) => (
                  <tr key={invoice.id}>
                    <td>
                      <Link href={`/sales/${invoice.id}`} className="font-medium text-[var(--accent-soft-ink)] hover:underline">
                        {invoice.number ?? t("sales.status.draft")}
                      </Link>
                    </td>
                    <td className="text-ink">{invoice.customerName || t("sales.new.walkIn")}</td>
                    <td className="hidden text-muted sm:table-cell">{invoice.issueDate}</td>
                    <td className="num tnum">{invoice.totalsLabel.total}</td>
                    <td className="num tnum">{invoice.totalsLabel.balance}</td>
                    <td>
                      <Badge tone={statusTone(invoice.status)} dot>
                        {t(`sales.status.${invoice.status}`)}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
