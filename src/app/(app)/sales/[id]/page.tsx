"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft, Check, FileText, Link2, Mail, Printer, Share2, Undo2 } from "lucide-react";
import { Badge, Button, Card, Field, Input, Sheet, toast } from "@/components/ui";
import { formatMoney, formatQuantity, parseMoney } from "@/domain/money";
import { t } from "@/lib/i18n";
import { useActiveBusiness } from "@/lib/live-business";
import { api, statusTone, type InvoiceDto, type PaymentMethodDto } from "@/lib/sales";

export default function InvoiceDetailPage() {
  const params = useParams<{ id: string }>();
  const invoiceId = params.id;
  const { business } = useActiveBusiness();

  const [invoice, setInvoice] = useState<InvoiceDto | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [payOpen, setPayOpen] = useState(false);
  const [methods, setMethods] = useState<PaymentMethodDto[]>([]);
  const [methodId, setMethodId] = useState("");
  const [amount, setAmount] = useState("");

  const [creditOpen, setCreditOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [creditAmount, setCreditAmount] = useState("");
  const [voidInvoice, setVoidInvoice] = useState(false);

  const [link, setLink] = useState<string | null>(null);

  const currency = invoice?.currency ?? business?.currency ?? "AED";
  const money = (value: string | bigint) => formatMoney(BigInt(value), currency);

  const reload = async () => {
    if (!business) return;
    try {
      const body = await api<{ invoice: InvoiceDto }>(`/api/businesses/${business.id}/invoices/${invoiceId}`);
      setInvoice(body.invoice);
      setAmount((Number(body.invoice.balanceMinor) / 100).toFixed(2));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  useEffect(() => {
    void reload();
    if (!business) return;
    (async () => {
      try {
        const body = await api<{ methods: PaymentMethodDto[] }>(`/api/businesses/${business.id}/payment-methods`);
        const active = (body.methods ?? []).filter((method) => method.active);
        setMethods(active);
        setMethodId(active[0]?.id ?? "");
      } catch {
        /* payment sheet shows what it has */
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [business, invoiceId]);

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const finalize = () =>
    act(async () => {
      if (!business || !invoice) return;
      await api(`/api/businesses/${business.id}/invoices/${invoice.id}/finalize`, {
        method: "POST",
        body: JSON.stringify({ idempotencyKey: `web-finalize-${invoice.id}` }),
      });
      await reload();
      toast(t("sales.detail.finalized"));
    });

  const recordPayment = () =>
    act(async () => {
      if (!business || !invoice) return;
      const minor = parseMoney(amount, currency);
      await api(`/api/businesses/${business.id}/payments`, {
        method: "POST",
        body: JSON.stringify({
          methodId,
          amountMinor: minor.toString(),
          customerId: invoice.customerId,
          allocations: [
            {
              invoiceId: invoice.id,
              amountMinor: (minor < BigInt(invoice.balanceMinor) ? minor : BigInt(invoice.balanceMinor)).toString(),
            },
          ],
          idempotencyKey: `web-pay-${invoice.id}-${Date.now()}`,
        }),
      });
      setPayOpen(false);
      await reload();
      toast(t("sales.new.paymentSaved"));
    });

  const createCredit = () =>
    act(async () => {
      if (!business || !invoice) return;
      const minor = parseMoney(creditAmount, currency);
      const body = await api<{ creditNote: { number: string } }>(`/api/businesses/${business.id}/credit-notes`, {
        method: "POST",
        body: JSON.stringify({
          invoiceId: invoice.id,
          reason,
          voidsInvoice: voidInvoice,
          idempotencyKey: `web-credit-${invoice.id}-${Date.now()}`,
          lines: [
            {
              description: reason,
              quantity: "1",
              unitPriceMinor: minor.toString(),
              taxRateBp: invoice.lines[0]?.taxRateBp ?? 0,
              taxName: invoice.lines[0]?.taxName ?? "",
            },
          ],
        }),
      });
      setCreditOpen(false);
      setReason("");
      setCreditAmount("");
      await reload();
      toast(t("sales.detail.creditCreated", { number: body.creditNote.number }));
    });

  const share = () =>
    act(async () => {
      if (!business || !invoice) return;
      const body = await api<{ link: { url: string } }>(`/api/businesses/${business.id}/invoices/${invoice.id}/share`, {
        method: "POST",
      });
      setLink(body.link.url);
      await reload();
    });

  const revoke = () =>
    act(async () => {
      if (!business || !invoice) return;
      await api(`/api/businesses/${business.id}/invoices/${invoice.id}/share`, { method: "DELETE" });
      setLink(null);
      await reload();
    });

  const email = () =>
    act(async () => {
      if (!business || !invoice) return;
      const body = await api<{ to: string }>(`/api/businesses/${business.id}/invoices/${invoice.id}/email`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      toast(`Email queued for ${body.to}`);
    });

  if (error) {
    return (
      <Card>
        <p className="text-[13px] text-[var(--bad)]">{error || t("sales.detail.notFound")}</p>
        <Link href="/sales" className="mt-2 inline-block text-[12.5px] text-[var(--accent-soft-ink)]">
          {t("sales.detail.back")}
        </Link>
      </Card>
    );
  }

  if (!invoice) {
    return <p className="text-[12.5px] text-muted">{t("sales.detail.loading")}</p>;
  }

  const pdfHref = business ? `/api/businesses/${business.id}/invoices/${invoice.id}/pdf` : "#";
  const finalized = invoice.finalizedAt !== null;
  const canWrite = business ? ["owner", "admin", "manager", "sales"].includes(business.role) : false;
  const canCredit = business ? ["owner", "admin", "manager", "accountant"].includes(business.role) : false;

  return (
    <>
      <div className="mb-4 text-[12px] text-muted">
        <Link href="/sales" className="inline-flex items-center gap-1 hover:text-ink">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> {t("sales.title")}
        </Link>
      </div>

      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="display text-[24px] font-semibold tracking-[-0.028em] text-ink">
              {invoice.number ?? t("sales.status.draft")}
            </h1>
            <Badge tone={statusTone(invoice.status)} dot>
              {t(`sales.status.${invoice.status}`)}
            </Badge>
          </div>
          <p className="mt-1 text-[12.5px] text-muted">
            {invoice.customerName || t("sales.new.walkIn")} · {invoice.issueDate}
            {invoice.dueDate ? ` · ${t("sales.new.dueDate")} ${invoice.dueDate}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!finalized && canWrite ? (
            <Button variant="primary" icon={Check} onClick={finalize} disabled={busy}>
              {t("sales.detail.finalize")}
            </Button>
          ) : null}
          <a
            href={pdfHref}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-[9px] border border-line bg-[var(--surface)] px-3 py-2 text-[12.5px] font-medium text-ink hover:border-[var(--line-strong)]"
          >
            <FileText className="h-3.5 w-3.5" aria-hidden /> {t("sales.detail.pdf")}
          </a>
          <a
            href={`${pdfHref}?paper=receipt`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-[9px] border border-line bg-[var(--surface)] px-3 py-2 text-[12.5px] font-medium text-ink hover:border-[var(--line-strong)]"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden /> {t("sales.detail.receipt")}
          </a>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <Card pad={false}>
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t("sales.new.description")}</th>
                    <th className="num">{t("sales.new.quantity")}</th>
                    <th className="num">{t("sales.new.price")}</th>
                    <th className="num">{t("sales.new.taxLabel")}</th>
                    <th className="num">{t("sales.new.amount")}</th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.lines.map((line) => (
                    <tr key={line.id}>
                      <td>
                        <span className="block text-[12.5px] text-ink">{line.description || line.productName}</span>
                        {line.sku ? <span className="block text-[10.5px] text-muted">{line.sku}</span> : null}
                      </td>
                      <td className="num tnum">{formatQuantity(line.quantity)}</td>
                      <td className="num tnum">{money(line.unitPriceMinor)}</td>
                      <td className="num text-muted">{(line.taxRateBp / 100).toFixed(line.taxRateBp % 100 === 0 ? 0 : 2)}%</td>
                      <td className="num tnum">{money(line.totalMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="ms-auto max-w-[320px] space-y-2 border-t border-line p-4 text-[12.5px]">
              <div className="flex justify-between gap-4">
                <dt className="text-muted">{t("sales.new.subtotal")}</dt>
                <dd className="tnum text-ink">{money(invoice.subtotalMinor)}</dd>
              </div>
              {BigInt(invoice.discountMinor) > 0n ? (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">{t("sales.new.discount")}</dt>
                  <dd className="tnum text-ink">−{money(invoice.discountMinor)}</dd>
                </div>
              ) : null}
              {invoice.taxes.map((tax) => (
                <div key={`${tax.rateBp}-${tax.name}`} className="flex justify-between gap-4">
                  <dt className="text-muted">
                    {tax.name || t("sales.new.taxLabel")} {(tax.rateBp / 100).toFixed(tax.rateBp % 100 === 0 ? 0 : 2)}%
                  </dt>
                  <dd className="tnum text-ink">{money(tax.taxMinor)}</dd>
                </div>
              ))}
              <div className="flex justify-between gap-4 border-t border-line pt-2 text-[14px] font-semibold">
                <dt className="text-ink">{t("sales.new.total")}</dt>
                <dd className="tnum text-ink">{invoice.totalsLabel.total}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted">{t("sales.detail.paid")}</dt>
                <dd className="tnum text-ink">−{money(invoice.paidMinor)}</dd>
              </div>
              <div className="flex justify-between gap-4 text-[14px] font-semibold">
                <dt className="text-ink">{t("sales.detail.balance")}</dt>
                <dd className="tnum text-ink">{invoice.totalsLabel.balance}</dd>
              </div>
            </dl>
          </Card>

          {invoice.notes ? (
            <Card>
              <h2 className="text-[13px] font-semibold text-ink">{t("sales.new.note")}</h2>
              <p className="mt-1 whitespace-pre-line text-[12.5px] text-muted">{invoice.notes}</p>
            </Card>
          ) : null}

          {invoice.payments.length > 0 ? (
            <Card pad={false}>
              <h2 className="border-b border-line px-4 py-3 text-[13px] font-semibold text-ink">{t("sales.detail.paymentsTitle")}</h2>
              <ul className="divide-y divide-[var(--line)]">
                {invoice.payments.map((payment) => (
                  <li key={`${payment.id}-${payment.paidOn}`} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[12.5px]">
                    <span className="text-ink">
                      {payment.methodName}
                      {payment.reference ? <span className="text-muted"> · {payment.reference}</span> : null}
                      {payment.reversed ? <Badge tone="warn">{t("sales.detail.revoke")}</Badge> : null}
                    </span>
                    <span className="tnum text-ink">{money(payment.amountMinor)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {invoice.creditNotes.length > 0 ? (
            <Card pad={false}>
              <h2 className="border-b border-line px-4 py-3 text-[13px] font-semibold text-ink">{t("sales.detail.linkedCredits")}</h2>
              <ul className="divide-y divide-[var(--line)]">
                {invoice.creditNotes.map((note) => (
                  <li key={note.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[12.5px]">
                    <span className="text-ink">
                      {note.number} <span className="text-muted">· {note.reason}</span>
                    </span>
                    <span className="tnum text-ink">{money(note.totalMinor)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>

        <div className="space-y-3">
          {business?.country === "SA" ? (
            <Card>
              <p role="note" className="text-[11px] leading-relaxed text-muted">
                {t("sales.detail.saudiNotice")}
              </p>
            </Card>
          ) : null}

          {finalized && canWrite && BigInt(invoice.balanceMinor) > 0n && !invoice.voided ? (
            <Card>
              <Button block variant="primary" onClick={() => setPayOpen(true)}>
                {t("sales.detail.pay")}
              </Button>
            </Card>
          ) : null}

          {finalized && canCredit && invoice.creditedMinor !== invoice.totalMinor && !invoice.voided ? (
            <Card>
              <Button
                block
                icon={Undo2}
                onClick={() => {
                  setCreditAmount((Number(invoice.creditableMinor) / 100).toFixed(2));
                  setCreditOpen(true);
                }}
              >
                {t("sales.detail.creditNote")}
              </Button>
            </Card>
          ) : null}

          {finalized ? (
            <Card>
              <h2 className="text-[13px] font-semibold text-ink">{t("sales.detail.share")}</h2>
              <div className="mt-2 space-y-2">
                <Button block size="sm" icon={Share2} onClick={share} disabled={busy}>
                  {t("sales.detail.share")}
                </Button>
                <Button block size="sm" icon={Mail} onClick={email} disabled={busy}>
                  {t("sales.detail.email")}
                </Button>
                {link ? (
                  <div className="space-y-2 rounded-[10px] bg-[var(--surface-2)] p-2">
                    <p className="break-all text-[11px] text-ink-2">{link}</p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        onClick={async () => {
                          await navigator.clipboard.writeText(link);
                          toast(t("sales.detail.copy"));
                        }}
                      >
                        {t("sales.detail.copy")}
                      </Button>
                      <a
                        href={`https://wa.me/?text=${encodeURIComponent(link)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-[8px] border border-line px-2.5 py-1.5 text-[12px] font-medium text-ink"
                      >
                        <Link2 className="h-3.5 w-3.5" aria-hidden /> {t("sales.detail.whatsapp")}
                      </a>
                      <Button size="sm" onClick={revoke}>
                        {t("sales.detail.revoke")}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            </Card>
          ) : null}
        </div>
      </div>

      <Sheet
        open={payOpen}
        onClose={() => setPayOpen(false)}
        title={t("sales.detail.pay")}
        description={`${t("sales.detail.balance")}: ${invoice.totalsLabel.balance}`}
        footer={
          <div className="flex gap-2">
            <Button block onClick={() => setPayOpen(false)}>
              {t("detail.back")}
            </Button>
            <Button block variant="primary" onClick={recordPayment} disabled={busy}>
              {t("sales.new.recordPayment")}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Field label={t("sales.new.paymentMethod")} htmlFor="pay-method">
            <select id="pay-method" className="input select" value={methodId} onChange={(event) => setMethodId(event.target.value)}>
              {methods.map((method) => (
                <option key={method.id} value={method.id}>
                  {method.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("sales.new.amountReceived")} htmlFor="pay-amount">
            <Input id="pay-amount" className="tnum" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </Field>
        </div>
      </Sheet>

      <Sheet
        open={creditOpen}
        onClose={() => setCreditOpen(false)}
        title={t("sales.detail.creditNote")}
        description={`${invoice.number ?? ""} · ${money(invoice.creditableMinor)}`}
        footer={
          <div className="flex gap-2">
            <Button block onClick={() => setCreditOpen(false)}>
              {t("detail.back")}
            </Button>
            <Button block variant="primary" onClick={createCredit} disabled={busy}>
              {t("sales.detail.createCredit")}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Field label={t("sales.detail.reason")} htmlFor="credit-reason">
            <Input id="credit-reason" value={reason} onChange={(event) => setReason(event.target.value)} />
          </Field>
          <Field label={t("sales.detail.creditAmount")} htmlFor="credit-amount">
            <Input id="credit-amount" className="tnum" inputMode="decimal" value={creditAmount} onChange={(event) => setCreditAmount(event.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-[12.5px] text-ink-2">
            <input type="checkbox" checked={voidInvoice} onChange={(event) => setVoidInvoice(event.target.checked)} />
            {t("sales.detail.voidedCredit")}
          </label>
        </div>
      </Sheet>
    </>
  );
}
