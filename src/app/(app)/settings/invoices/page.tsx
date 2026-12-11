"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Button, Card, Field, Input, toast } from "@/components/ui";
import { t } from "@/lib/i18n";
import { useActiveBusiness } from "@/lib/live-business";
import { api } from "@/lib/sales";

type Account = { id: string; code: string; name: string; type: string };
type Settings = {
  invoiceNumberFormat: string;
  creditNoteNumberFormat: string;
  terms: string;
  footer: string;
  template: { accent?: string; footer?: string; showLogo?: boolean };
  taxNumber: string;
  address: string;
  accounts: { receivable: string; revenue: string; tax: string; advance: string };
  accountList: Account[];
};

export default function InvoiceSettingsPage() {
  const { business } = useActiveBusiness();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!business) return;
    let cancelled = false;
    (async () => {
      try {
        const body = await api<{ settings: Settings }>(`/api/businesses/${business.id}/invoice-settings`);
        if (!cancelled) setSettings(body.settings);
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [business]);

  const patch = (value: Partial<Settings>) => setSettings((current) => (current ? { ...current, ...value } : current));

  const save = async () => {
    if (!business || !settings) return;
    setSaving(true);
    try {
      const body = await api<{ settings: Settings }>(`/api/businesses/${business.id}/invoice-settings`, {
        method: "PATCH",
        body: JSON.stringify({
          invoiceNumberFormat: settings.invoiceNumberFormat,
          creditNoteNumberFormat: settings.creditNoteNumberFormat,
          terms: settings.terms,
          footer: settings.footer,
          taxNumber: settings.taxNumber,
          address: settings.address,
          template: settings.template,
          accounts: settings.accounts,
        }),
      });
      setSettings(body.settings);
      toast(t("sales.settings.saved"));
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  if (!settings) return <p className="text-[12.5px] text-muted">{t("detail.loading")}</p>;

  const accountSelect = (label: string, key: keyof Settings["accounts"]) => (
    <Field label={label} htmlFor={`account-${key}`}>
      <select
        id={`account-${key}`}
        className="input select"
        value={settings.accounts[key]}
        onChange={(event) => patch({ accounts: { ...settings.accounts, [key]: event.target.value } })}
      >
        {settings.accountList.map((account) => (
          <option key={account.id} value={account.id}>
            {account.code} · {account.name}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <>
      <div className="mb-4 text-[12px] text-muted">
        <Link href="/sales" className="inline-flex items-center gap-1 hover:text-ink">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> {t("sales.title")}
        </Link>
      </div>

      <div className="mb-5">
        <h1 className="display text-[26px] font-semibold tracking-[-0.028em] text-ink">{t("sales.settings.title")}</h1>
        <p className="mt-1 text-[12.5px] text-muted">{t("sales.settings.subtitle")}</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="text-[13.5px] font-semibold text-ink">{t("sales.detail.pdf")}</h2>
          <div className="mt-3 space-y-3">
            <Field label={t("sales.settings.numberFormat")} htmlFor="number-format" hint="{YYYY} {MM} {SEQ:5}">
              <Input
                id="number-format"
                value={settings.invoiceNumberFormat}
                onChange={(event) => patch({ invoiceNumberFormat: event.target.value })}
              />
            </Field>
            <Field label={t("sales.settings.creditFormat")} htmlFor="credit-format" hint="{YYYY} {MM} {SEQ:5}">
              <Input
                id="credit-format"
                value={settings.creditNoteNumberFormat}
                onChange={(event) => patch({ creditNoteNumberFormat: event.target.value })}
              />
            </Field>
            <Field label={t("sales.settings.terms")} htmlFor="terms">
              <textarea
                id="terms"
                className="input textarea"
                rows={3}
                value={settings.terms}
                onChange={(event) => patch({ terms: event.target.value })}
              />
            </Field>
            <Field label={t("sales.settings.footer")} htmlFor="footer">
              <textarea
                id="footer"
                className="input textarea"
                rows={2}
                value={settings.footer}
                onChange={(event) => patch({ footer: event.target.value })}
              />
            </Field>
            <Field label={t("sales.settings.accent")} htmlFor="accent" hint="#1f6f5c">
              <input
                id="accent"
                type="color"
                className="h-[38px] w-full rounded-[10px] border border-line bg-[var(--surface)] p-1"
                value={settings.template?.accent ?? "#1f6f5c"}
                onChange={(event) => patch({ template: { ...settings.template, accent: event.target.value } })}
              />
            </Field>
            <Field label={t("sales.settings.taxNumber")} htmlFor="tax-number">
              <Input id="tax-number" value={settings.taxNumber} onChange={(event) => patch({ taxNumber: event.target.value })} />
            </Field>
            <Field label={t("sales.settings.address")} htmlFor="address">
              <textarea
                id="address"
                className="input textarea"
                rows={2}
                value={settings.address}
                onChange={(event) => patch({ address: event.target.value })}
              />
            </Field>
          </div>
        </Card>

        <Card>
          <h2 className="text-[13.5px] font-semibold text-ink">{t("sales.settings.subtitle")}</h2>
          <div className="mt-3 space-y-3">
            {accountSelect(t("sales.settings.receivable"), "receivable")}
            {accountSelect(t("sales.settings.revenue"), "revenue")}
            {accountSelect(t("sales.settings.tax"), "tax")}
            {accountSelect(t("sales.settings.advance"), "advance")}
          </div>
          <p className="mt-4 text-[11.5px] leading-relaxed text-muted">
            {t("sales.settings.subtitle")} · {business?.name ?? ""}
          </p>
          <div className="mt-4">
            <Button variant="primary" onClick={save} disabled={saving}>
              {saving ? t("sales.new.saving") : t("sales.settings.save")}
            </Button>
          </div>
        </Card>
      </div>
    </>
  );
}
