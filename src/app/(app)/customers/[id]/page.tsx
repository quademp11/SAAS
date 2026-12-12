"use client";

/**
 * The customer statement. Every figure comes from /api/.../ledger, which reads
 * the documents; nothing here is sample data. Actions post through the same
 * services the sales screens use, so the journal entry is never optional.
 */

import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Download, FileSpreadsheet, MessageCircle, Plus, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, Card, EmptyState, Field, Input, PageHeader, Progress, SectionTitle, Sheet, toast } from "@/components/ui";
import { formatMoney, parseMoney } from "@/domain/money";
import { t } from "@/lib/i18n";
import { useActiveBusiness } from "@/lib/live-business";
import { api } from "@/lib/sales";

type Entry = {
  id: string;
  date: string;
  kind: "invoice" | "payment" | "credit_note" | "opening_balance" | "write_off" | "write_off_reversal";
  description: string;
  reference: string;
  invoiceId: string | null;
  writeOffId: string | null;
  debitMinor: string;
  creditMinor: string;
  balanceMinor: string;
};

type Ledger = {
  customer: { id: string; name: string; phone: string; email: string; address: string; taxNumber: string; creditLimitMinor: number };
  currency: string;
  balanceMinor: string;
  balanceLabel: string;
  customerCreditMinor: string;
  creditLimitMinor: number;
  creditLimitMode: "off" | "warn" | "block";
  lastPaymentDate: string | null;
  openInvoices: { id: string; number: string | null; issueDate: string; dueDate: string | null; totalMinor: string; balanceMinor: string }[];
  ageing: { label: string; minor: string }[];
  ageingTotalMinor: string;
  entries: Entry[];
};

type PaymentMethod = { id: string; name: string; active: boolean };

const WRITE_ROLES = ["owner", "admin", "manager", "accountant"];
const PAY_ROLES = ["owner", "admin", "manager", "sales"];

export default function CustomerLedgerPage() {
  const params = useParams<{ id: string }>();
  const customerId = params.id;
  const { business } = useActiveBusiness();

  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [methodId, setMethodId] = useState("");
  const [sheet, setSheet] = useState<"pay" | "opening" | "writeoff" | "reminder" | null>(null);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [reminder, setReminder] = useState<{ text: string; whatsappUrl: string } | null>(null);

  const currency = ledger?.currency ?? business?.currency ?? "AED";
  const money = (value: string | bigint) => `${currency} ${formatMoney(BigInt(value), currency)}`;
  const canPay = business ? PAY_ROLES.includes(business.role) : false;
  const canWrite = business ? WRITE_ROLES.includes(business.role) : false;
  const balance = ledger ? BigInt(ledger.balanceMinor) : 0n;
  const utilisation = ledger && ledger.creditLimitMinor > 0 ? Number(balance) / ledger.creditLimitMinor : 0;

  const reload = async () => {
    if (!business) return;
    try {
      const body = await api<{ ledger: Ledger }>(`/api/businesses/${business.id}/customers/${customerId}/ledger`);
      setLedger(body.ledger);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [business, customerId]);

  useEffect(() => {
    if (!business) return;
    (async () => {
      try {
        const body = await api<{ methods: PaymentMethod[] }>(`/api/businesses/${business.id}/payment-methods`);
        const active = (body.methods ?? []).filter((method) => method.active);
        setMethods(active);
        setMethodId(active[0]?.id ?? "");
      } catch {
        /* the sheet lists what it has */
      }
    })();
  }, [business]);

  const openSheet = (kind: typeof sheet) => {
    setReminder(null);
    setReason("");
    setDate(new Date().toISOString().slice(0, 10));
    if (kind === "pay") setAmount((Number(balance > 0n ? balance : 0n) / 100).toFixed(2));
    if (kind === "writeoff") setAmount((Number(balance > 0n ? balance : 0n) / 100).toFixed(2));
    if (kind === "opening") setAmount("");
    setSheet(kind);
  };

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
      setSheet(null);
      await reload();
      toast(t("ledger.recorded"));
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const receive = () =>
    act(async () => {
      if (!business || !ledger) return;
      const minor = parseMoney(amount, currency);
      if (minor <= 0n) throw new Error("Enter an amount");
      let left = minor;
      const allocations: { invoiceId: string; amountMinor: string }[] = [];
      for (const invoice of ledger.openInvoices) {
        if (left <= 0n) break;
        const open = BigInt(invoice.balanceMinor);
        const take = open < left ? open : left;
        allocations.push({ invoiceId: invoice.id, amountMinor: take.toString() });
        left -= take;
      }
      await api(`/api/businesses/${business.id}/payments`, {
        method: "POST",
        body: JSON.stringify({
          methodId,
          amountMinor: minor.toString(),
          customerId,
          allocations,
          idempotencyKey: `ledger-pay-${customerId}-${Date.now()}`,
        }),
      });
    });

  const recordOpening = () =>
    act(async () => {
      if (!business) return;
      await api(`/api/businesses/${business.id}/customers/${customerId}/opening-balance`, {
        method: "POST",
        body: JSON.stringify({
          amountMinor: parseMoney(amount, currency).toString(),
          asOfDate: date,
          reason,
          idempotencyKey: `ledger-opening-${customerId}-${Date.now()}`,
        }),
      });
    });

  const writeOff = () =>
    act(async () => {
      if (!business) return;
      await api(`/api/businesses/${business.id}/customers/${customerId}/write-off`, {
        method: "POST",
        body: JSON.stringify({
          amountMinor: parseMoney(amount, currency).toString(),
          writtenOffOn: date,
          reason,
          idempotencyKey: `ledger-writeoff-${customerId}-${Date.now()}`,
        }),
      });
    });

  const reverse = (entry: Entry) =>
    act(async () => {
      if (!business || !entry.writeOffId) return;
      await api(`/api/businesses/${business.id}/customers/${customerId}/write-offs/${entry.writeOffId}/reverse`, {
        method: "POST",
        body: JSON.stringify({
          writtenOffOn: new Date().toISOString().slice(0, 10),
          reason: t("ledger.reverseReason"),
          idempotencyKey: `ledger-reverse-${entry.writeOffId}`,
        }),
      });
    });

  // The reminder keeps its sheet open: the draft is the point of the action.
  const draftReminder = async (channel: "whatsapp" | "email") => {
    if (!business) return;
    setBusy(true);
    try {
      const body = await api<{ reminder: { text: string; whatsappUrl: string; emailQueued: boolean } }>(
        `/api/businesses/${business.id}/customers/${customerId}/reminder`,
        { method: "POST", body: JSON.stringify({ channel }) },
      );
      setReminder({ text: body.reminder.text, whatsappUrl: body.reminder.whatsappUrl });
      if (channel === "email") toast(t("ledger.reminderQueued"));
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  if (error) {
    return (
      <Card>
        <p role="alert" className="text-[13px] text-[var(--bad)]">
          {error}
        </p>
        <Link href="/customers" className="mt-2 inline-block text-[12.5px] text-[var(--accent-soft-ink)]">
          {t("ledger.back")}
        </Link>
      </Card>
    );
  }

  if (!ledger) return <p className="text-[12.5px] text-muted">{t("ledger.loading")}</p>;

  const statementHref = business ? `/api/businesses/${business.id}/customers/${customerId}/statement` : "#";
  const tone = ledger.creditLimitMode === "block" ? "bad" : ledger.creditLimitMode === "warn" ? "warn" : "neutral";

  return (
    <>
      <div className="mb-4 text-[12px] text-muted">
        <Link href="/customers" className="inline-flex items-center gap-1 hover:text-ink">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> {t("ledger.back")}
        </Link>
      </div>

      <PageHeader
        eyebrow={t("ledger.title")}
        title={ledger.customer.name}
        subtitle={[ledger.customer.phone, ledger.customer.email, ledger.customer.address].filter(Boolean).join(" · ")}
        actions={
          <>
            <a
              href={statementHref}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-[9px] border border-line bg-[var(--surface)] px-3 py-2 text-[12.5px] font-medium text-ink hover:border-[var(--line-strong)]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden /> {t("ledger.statement")}
            </a>
            <a
              href={`${statementHref}?format=xlsx`}
              className="inline-flex items-center gap-1.5 rounded-[9px] border border-line bg-[var(--surface)] px-3 py-2 text-[12.5px] font-medium text-ink hover:border-[var(--line-strong)]"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden /> {t("ledger.excel")}
            </a>
            {canPay ? (
              <Button variant="primary" icon={Plus} onClick={() => openSheet("pay")} disabled={busy}>
                {t("ledger.receive")}
              </Button>
            ) : null}
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
        <div className="space-y-3">
          <Card>
            <div className="text-[12.5px] font-medium text-muted">{t("ledger.balance")}</div>
            <div className="tnum mt-1.5 text-[30px] font-semibold leading-none tracking-[-0.03em] text-ink" data-testid="customer-balance">
              {ledger.balanceLabel}
            </div>
            {balance < 0n ? (
              <p className="mt-1 text-[11.5px] text-[var(--good)]">
                {t("ledger.inCredit")}: {money(ledger.customerCreditMinor)}
              </p>
            ) : balance === 0n ? (
              <p className="mt-1 text-[11.5px] text-muted">{t("ledger.clear")}</p>
            ) : null}

            <div className="mt-4">
              <div className="flex items-center justify-between text-[11px] text-muted">
                <span>{t("ledger.creditLimit", { limit: money(BigInt(ledger.creditLimitMinor)) })}</span>
                <Badge tone={tone}>{ledger.creditLimitMode}</Badge>
              </div>
              <Progress value={Math.max(0, Math.min(1, utilisation))} className="mt-1.5" />
              <p className="mt-2 text-[10.5px] leading-relaxed text-muted">
                {ledger.creditLimitMode === "off"
                  ? t("ledger.creditModeOff")
                  : ledger.creditLimitMode === "block"
                    ? t("ledger.creditModeBlock")
                    : t("ledger.creditModeWarn")}
              </p>
            </div>

            <div className="mt-4 border-t border-line pt-3 text-[11.5px] text-muted">
              {ledger.lastPaymentDate ? t("ledger.lastPayment", { date: ledger.lastPaymentDate }) : t("ledger.neverPaid")}
            </div>
          </Card>

          <Card>
            <SectionTitle title={t("ledger.ageing")} hint={money(ledger.ageingTotalMinor)} />
            <dl className="mt-3 space-y-2 text-[12px]">
              {ledger.ageing.map((bucket) => (
                <div key={bucket.label} className="flex justify-between gap-3">
                  <dt className="text-muted">{bucket.label}</dt>
                  <dd className="tnum font-medium text-ink">{money(bucket.minor)}</dd>
                </div>
              ))}
            </dl>
          </Card>

          <Card>
            <SectionTitle title={t("ledger.reminder")} />
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" icon={MessageCircle} onClick={() => openSheet("reminder")} disabled={busy}>
                {t("ledger.reminder")}
              </Button>
            </div>
          </Card>

          {canWrite ? (
            <Card>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => openSheet("opening")} disabled={busy}>
                  {t("ledger.opening")}
                </Button>
                <Button size="sm" onClick={() => openSheet("writeoff")} disabled={busy || balance <= 0n}>
                  {t("ledger.writeOff")}
                </Button>
              </div>
            </Card>
          ) : null}
        </div>

        <div className="space-y-4">
          <Card pad={false}>
            <div className="px-5 pb-3 pt-5">
              <SectionTitle title={t("ledger.entries")} hint={t("ledger.entriesHint")} />
            </div>
            {ledger.entries.length === 0 ? (
              <div className="px-5 pb-5">
                <EmptyState
                  icon={Plus}
                  title={t("ledger.noEntries")}
                  body={ledger.customer.name}
                  action={
                    <Link href="/sales/new">
                      <Button variant="primary">{t("ledger.emptyAction")}</Button>
                    </Link>
                  }
                />
              </div>
            ) : (
              <>
                <div className="table-wrap hidden sm:block" tabIndex={0} role="region" aria-label={t("ledger.entries")}>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>{t("ledger.date")}</th>
                        <th>{t("sales.new.description")}</th>
                        <th className="num">{t("sales.detail.paid")}</th>
                        <th className="num">{t("ledger.receive")}</th>
                        <th className="num">{t("ledger.balance")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledger.entries.map((entry) => (
                        <tr key={entry.id}>
                          <td className="whitespace-nowrap">{entry.date}</td>
                          <td>
                            <div className="text-[12.5px] font-medium text-ink">{entry.description}</div>
                            {entry.reference ? <div className="text-[10.5px] text-muted">{entry.reference}</div> : null}
                          </td>
                          <td className="num tnum">{BigInt(entry.debitMinor) > 0n ? money(entry.debitMinor) : "—"}</td>
                          <td className="num tnum text-[var(--good)]">
                            {BigInt(entry.creditMinor) > 0n ? money(entry.creditMinor) : "—"}
                            {entry.kind === "write_off" && entry.writeOffId && canWrite ? (
                              <button
                                className="ms-2 inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-soft-ink)]"
                                onClick={() => void reverse(entry)}
                                disabled={busy}
                              >
                                <Undo2 className="h-3 w-3" aria-hidden /> {t("ledger.reverse")}
                              </button>
                            ) : null}
                          </td>
                          <td className="num tnum font-semibold">{money(entry.balanceMinor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="sm:hidden">
                  {ledger.entries.map((entry) => (
                    <div key={entry.id} className="border-t border-line px-4 py-3 first:border-t-0">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-medium text-ink">{entry.description}</div>
                          <div className="text-[10.5px] text-muted">
                            {entry.date}
                            {entry.reference ? ` · ${entry.reference}` : ""}
                          </div>
                        </div>
                        <div className="text-end">
                          <div className="tnum text-[12.5px] font-semibold text-ink">{money(entry.balanceMinor)}</div>
                          <div className="tnum text-[10.5px] text-muted">
                            {BigInt(entry.creditMinor) > 0n ? `−${money(entry.creditMinor)}` : `+${money(entry.debitMinor)}`}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </Card>

          <Card pad={false}>
            <h2 className="border-b border-line px-5 py-3 text-[13px] font-semibold text-ink">{t("ledger.openInvoices")}</h2>
            {ledger.openInvoices.length === 0 ? (
              <p className="px-5 py-4 text-[12px] text-muted">{t("ledger.noOpenInvoices")}</p>
            ) : (
              <ul className="divide-y divide-[var(--line)]">
                {ledger.openInvoices.map((invoice) => (
                  <li key={invoice.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-[12.5px]">
                    <Link href={`/sales/${invoice.id}`} className="text-ink hover:underline">
                      {invoice.number ?? "—"}
                      <span className="ms-2 text-[10.5px] text-muted">{invoice.dueDate ? `Due ${invoice.dueDate}` : invoice.issueDate}</span>
                    </Link>
                    <span className="tnum font-medium text-ink">{money(invoice.balanceMinor)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <Sheet
        open={sheet === "pay"}
        onClose={() => setSheet(null)}
        title={t("ledger.receive")}
        description={ledger.customer.name}
        footer={
          <div className="flex gap-2">
            <Button block onClick={() => setSheet(null)}>{t("ledger.cancel")}</Button>
            <Button block variant="primary" onClick={() => void receive()} disabled={busy || !methodId}>
              {busy ? t("ledger.saving") : t("ledger.save")}
            </Button>
          </div>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("ledger.amount")} htmlFor="pay-amount">
            <Input id="pay-amount" inputMode="decimal" className="input-lg tnum" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </Field>
          <Field label={t("ledger.method")} htmlFor="pay-method">
            <select id="pay-method" className="input input-lg select" value={methodId} onChange={(event) => setMethodId(event.target.value)}>
              {methods.map((method) => (
                <option key={method.id} value={method.id}>
                  {method.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-muted">
          {parseMoney(amount || "0", currency) > balance ? t("ledger.overLimit") : ""} {t("ledger.entriesHint")}
        </p>
      </Sheet>

      <Sheet
        open={sheet === "opening" || sheet === "writeoff"}
        onClose={() => setSheet(null)}
        title={sheet === "opening" ? t("ledger.opening") : t("ledger.writeOff")}
        description={sheet === "opening" ? t("ledger.openingHint") : t("ledger.writeOffHint")}
        footer={
          <div className="flex gap-2">
            <Button block onClick={() => setSheet(null)}>{t("ledger.cancel")}</Button>
            <Button
              block
              variant="primary"
              onClick={() => void (sheet === "opening" ? recordOpening() : writeOff())}
              disabled={busy || reason.trim().length < 3}
            >
              {busy ? t("ledger.saving") : t("ledger.save")}
            </Button>
          </div>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("ledger.amount")} htmlFor="doc-amount">
            <Input id="doc-amount" inputMode="decimal" className="tnum" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </Field>
          <Field label={t("ledger.date")} htmlFor="doc-date">
            <Input id="doc-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </Field>
        </div>
        <Field label={t("ledger.reason")} htmlFor="doc-reason" className="mt-3">
          <Input id="doc-reason" value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} />
        </Field>
      </Sheet>

      <Sheet
        open={sheet === "reminder"}
        onClose={() => setSheet(null)}
        title={t("ledger.reminder")}
        description={ledger.customer.name}
        footer={
          <div className="flex flex-wrap gap-2">
            <Button block onClick={() => setSheet(null)}>{t("ledger.cancel")}</Button>
            <Button block onClick={() => void draftReminder("email")} disabled={busy}>
              {t("ledger.reminderEmail")}
            </Button>
          </div>
        }
      >
        {reminder ? (
          <div className="space-y-3">
            <p className="rounded-[10px] bg-[var(--surface-2)] p-3 text-[12px] leading-relaxed text-ink-2">{reminder.text}</p>
            <a href={reminder.whatsappUrl} target="_blank" rel="noreferrer" className="inline-flex text-[12.5px] font-semibold text-[var(--accent-soft-ink)]">
              {t("ledger.reminderWhatsApp")}
            </a>
          </div>
        ) : (
          <Button onClick={() => void draftReminder("whatsapp")} disabled={busy}>
            {t("ledger.reminderWhatsApp")}
          </Button>
        )}
      </Sheet>
    </>
  );
}
