"use client";

/**
 * The real first-run surface on the dashboard: trial days, the setup checklist
 * (read from actual rows, never stored ticks), and the one-click sample-data
 * control. It renders only when the signed-in user has a business, so the
 * prototype screens around it stay usable when signed out.
 */

import Link from "next/link";
import { Check, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, Progress } from "@/components/ui";
import { t } from "@/lib/i18n";

type ChecklistItem = {
  id: "product" | "customer" | "invoice" | "member";
  labelKey: string;
  hintKey: string;
  done: boolean;
  count: number;
  href: string;
};

type Overview = {
  counts: { products: number; customers: number; invoices: number; members: number };
  sample: { customers: number; products: number; invoices: number };
};

const HIDDEN_KEY = "setup-checklist-hidden";

export function SetupPanel() {
  const [businessId, setBusinessId] = useState<string | null>(null);
  const [trialEndsAt, setTrialEndsAt] = useState<string | null>(null);
  const [items, setItems] = useState<ChecklistItem[]>([]);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async (id: string) => {
    const response = await fetch(`/api/businesses/${id}/checklist`, { cache: "no-store" });
    if (!response.ok) return;
    const body = (await response.json()) as { checklist: ChecklistItem[]; overview: Overview };
    setItems(body.checklist);
    setOverview(body.overview);
  }, []);

  useEffect(() => {
    setHidden(localStorage.getItem(HIDDEN_KEY) === "1");
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/onboarding", { cache: "no-store" });
        // Signed out, or still in setup: the wizard owns those states.
        if (!response.ok) return;
        const body = (await response.json()) as {
          onboarding?: { business: { id: string; trialEndsAt: string | null; onboardingCompletedAt: string | null } } | null;
        };
        const business = body.onboarding?.business;
        if (cancelled || !business?.onboardingCompletedAt) return;
        setBusinessId(business.id);
        setTrialEndsAt(business.trialEndsAt);
        await load(business.id);
      } catch {
        // A dashboard must render even when the checklist cannot load.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function toggleSample(enabled: boolean) {
    if (!businessId) return;
    if (!enabled && !window.confirm(t("sample.confirm"))) {
      setNote(t("sample.kept"));
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      const response = await fetch(`/api/businesses/${businessId}/sample-data`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      if (!response.ok) {
        setNote(t("onboarding.error"));
        return;
      }
      setNote(enabled ? t("sample.loaded") : t("sample.removed"));
      await load(businessId);
    } finally {
      setBusy(false);
    }
  }

  function hide() {
    localStorage.setItem(HIDDEN_KEY, "1");
    setHidden(true);
  }

  function show() {
    localStorage.removeItem(HIDDEN_KEY);
    setHidden(false);
  }

  if (!businessId || items.length === 0) return null;

  if (hidden) {
    return (
      <button
        type="button"
        onClick={show}
        className="mb-4 text-[11.5px] font-medium text-muted underline-offset-2 hover:text-ink hover:underline"
      >
        {t("checklist.show")}
      </button>
    );
  }

  const done = items.filter((item) => item.done).length;
  const sampleTotal = overview ? overview.sample.customers + overview.sample.products + overview.sample.invoices : 0;
  const daysLeft = trialEndsAt
    ? Math.max(0, Math.ceil((new Date(trialEndsAt).getTime() - Date.now()) / (24 * 60 * 60 * 1000)))
    : 0;

  return (
    <Card className="mb-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[13px] font-semibold text-ink">{t("checklist.title")}</h2>
          <p className="mt-0.5 text-[11.5px] text-muted">
            {t("checklist.subtitle", { done, total: items.length })}
            {trialEndsAt ? ` · ${t("dashboard.trial", { days: daysLeft })}` : ""}
          </p>
        </div>
        <button
          type="button"
          onClick={hide}
          className="icon-btn h-7 w-7"
          aria-label={t("checklist.hide")}
        >
          <X className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>

      <Progress value={done / items.length} className="mt-3" />

      <ul className="mt-3 grid gap-1 sm:grid-cols-2">
        {items.map((item) => (
          <li key={item.id}>
            <Link
              href={item.href}
              className="flex items-center gap-2.5 rounded-[10px] px-2 py-2 hover:bg-[var(--surface-2)]"
              aria-label={`${t(item.labelKey)}${item.done ? `, ${t("checklist.done")}` : ""}`}
            >
              <span
                className={
                  item.done
                    ? "grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[var(--good-soft)] text-[var(--good)]"
                    : "grid h-5 w-5 shrink-0 place-items-center rounded-full border border-[var(--line-strong)] text-muted"
                }
              >
                {item.done ? <Check className="h-3 w-3" aria-hidden /> : <Sparkles className="h-3 w-3" aria-hidden />}
              </span>
              <span className="min-w-0 flex-1">
                <span className={item.done ? "block text-[12px] text-muted line-through" : "block text-[12px] font-medium text-ink"}>
                  {t(item.labelKey)}
                </span>
                <span className="block text-[10.5px] text-muted">{t(item.hintKey)}</span>
              </span>
              {item.done ? (
                <Badge tone="good">{item.count}</Badge>
              ) : (
                <span className="text-[11px] font-semibold text-[var(--accent-soft-ink)]">{t("checklist.doIt")}</span>
              )}
            </Link>
          </li>
        ))}
      </ul>

      <div className="mt-3 flex flex-col gap-2.5 border-t border-line pt-3 sm:flex-row sm:items-center sm:gap-3">
        {sampleTotal > 0 ? (
          <>
            <span className="flex min-w-0 flex-1 items-start gap-2 text-[11.5px] text-ink-2">
              <Badge tone="info" className="mt-0.5 shrink-0">
                {t("sample.marked")}
              </Badge>
              <span className="min-w-0 leading-relaxed">
                <span className="font-medium text-ink">{t("sample.banner")}</span>{" "}
                <span className="text-muted">{t("sample.bannerBody")}</span>
              </span>
            </span>
            <Button size="sm" className="self-start sm:self-auto" onClick={() => toggleSample(false)} disabled={busy}>
              {busy ? t("onboarding.saving") : t("sample.remove")}
            </Button>
          </>
        ) : (
          <>
            <span className="min-w-0 flex-1 text-[11.5px] leading-relaxed text-muted">
              {t("onboarding.sample.realNote")}
            </span>
            <Button size="sm" className="self-start sm:self-auto" onClick={() => toggleSample(true)} disabled={busy}>
              {busy ? t("onboarding.saving") : t("sample.load")}
            </Button>
          </>
        )}
      </div>
      {note ? (
        <p role="status" className="mt-2 text-[11px] text-muted">
          {note}
        </p>
      ) : null}
    </Card>
  );
}
