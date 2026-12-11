"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, Plus, Search, Trash2, UserPlus } from "lucide-react";
import { Badge, Button, Card, Field, Input, Sheet, toast } from "@/components/ui";
import { invoiceTotals } from "@/domain/invoice";
import { formatMoney, parseMoney } from "@/domain/money";
import { t } from "@/lib/i18n";
import { useActiveBusiness } from "@/lib/live-business";
import { api, type CustomerDto, type InvoiceDto, type PaymentMethodDto, type ProductDto } from "@/lib/sales";

type Line = {
  key: string;
  productId: string | null;
  description: string;
  quantity: string;
  unitPriceMinor: string;
  taxRateBp: number;
  taxName: string;
};

const DEFAULT_TAX_BP = 500;

let lineCounter = 0;
function newLine(product?: ProductDto, fallbackBp = DEFAULT_TAX_BP): Line {
  lineCounter += 1;
  return {
    key: `line-${lineCounter}`,
    productId: product?.id ?? null,
    description: product?.name ?? "",
    quantity: "1",
    unitPriceMinor: product?.priceMinor ?? "0",
    taxRateBp: product?.taxRateBp ?? fallbackBp,
    taxName: "VAT",
  };
}

export default function NewSalePage() {
  const router = useRouter();
  const { business, loading } = useActiveBusiness();
  const currency = business?.currency ?? "AED";

  const [lines, setLines] = useState<Line[]>([]);
  const [customers, setCustomers] = useState<CustomerDto[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [issueDate, setIssueDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [invoice, setInvoice] = useState<InvoiceDto | null>(null);

  const [search, setSearch] = useState("");
  const [results, setResults] = useState<ProductDto[]>([]);
  const [searching, setSearching] = useState(false);

  const [customerSheet, setCustomerSheet] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState("");
  const [newCustomerPhone, setNewCustomerPhone] = useState("");

  const [payOpen, setPayOpen] = useState(false);
  const [methods, setMethods] = useState<PaymentMethodDto[]>([]);
  const [methodId, setMethodId] = useState("");
  const [amount, setAmount] = useState("");

  useEffect(() => {
    if (!business) return;
    let cancelled = false;
    (async () => {
      try {
        const [customerBody, methodBody] = await Promise.all([
          api<{ rows: CustomerDto[] }>(`/api/businesses/${business.id}/customers?limit=200`),
          api<{ methods: PaymentMethodDto[] }>(`/api/businesses/${business.id}/payment-methods`),
        ]);
        if (cancelled) return;
        setCustomers(customerBody.rows ?? []);
        setMethods((methodBody.methods ?? []).filter((method) => method.active));
        setMethodId((methodBody.methods ?? []).find((method) => method.active)?.id ?? "");
      } catch {
        /* the empty state still works */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [business]);

  // Product search follows the typed text; a scanned barcode is looked up on Enter.
  useEffect(() => {
    if (!business || search.trim().length < 2) {
      setResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const body = await api<{ rows: ProductDto[] }>(
          `/api/businesses/${business.id}/products?q=${encodeURIComponent(search.trim())}&limit=8`,
        );
        if (!cancelled) setResults(body.rows ?? []);
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [business, search]);

  const totals = useMemo(() => {
    if (lines.length === 0) return null;
    try {
      return invoiceTotals(
        currency,
        lines.map((line) => ({
          quantity: line.quantity,
          unitPriceMinor: BigInt(line.unitPriceMinor || "0"),
          taxRateBp: line.taxRateBp,
          taxName: line.taxName,
        })),
      );
    } catch {
      return null;
    }
  }, [lines, currency]);

  const addProduct = (product: ProductDto) => {
    setLines((current) => {
      const existing = current.find((line) => line.productId === product.id);
      if (existing) {
        const quantity = Number(existing.quantity) + 1;
        return current.map((line) => (line.key === existing.key ? { ...line, quantity: String(quantity) } : line));
      }
      return [...current, newLine(product)];
    });
    setSearch("");
    setResults([]);
    toast(`${product.name} ${t("sales.new.addItem").toLowerCase()}`);
  };

  const updateLine = (key: string, patch: Partial<Line>) => {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  };

  const save = async (finalize: boolean) => {
    if (!business) return;
    if (lines.length === 0) {
      toast(t("sales.new.noLines"));
      return;
    }
    setSaving(true);
    try {
      const payload = {
        customerId: customerId || null,
        issueDate,
        dueDate: dueDate || null,
        notes,
        idempotencyKey: `web-sale-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        lines: lines.map((line) => ({
          productId: line.productId,
          description: line.description || "Item",
          quantity: line.quantity,
          unitPriceMinor: line.unitPriceMinor || "0",
          taxRateBp: line.taxRateBp,
          taxName: line.taxName,
        })),
      };
      const created = await api<{ invoice: InvoiceDto }>(`/api/businesses/${business.id}/invoices`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (!finalize) {
        toast(t("sales.new.draftSaved"));
        router.push(`/sales/${created.invoice.id}`);
        return;
      }
      const finalized = await api<{ invoice: InvoiceDto }>(
        `/api/businesses/${business.id}/invoices/${created.invoice.id}/finalize`,
        { method: "POST", body: JSON.stringify({ idempotencyKey: `web-finalize-${created.invoice.id}` }) },
      );
      setInvoice(finalized.invoice);
      setAmount((Number(finalized.invoice.balanceMinor) / 100).toFixed(2));
      toast(t("sales.new.finalized", { number: finalized.invoice.number ?? "" }));
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  const recordPayment = async () => {
    if (!business || !invoice) return;
    try {
      const minor = parseMoney(amount, currency);
      if (minor <= 0n) throw new Error(t("sales.new.amountReceived"));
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
      toast(t("sales.new.paymentSaved"));
      router.push(`/sales/${invoice.id}`);
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error));
    }
  };

  const quickAddCustomer = async () => {
    if (!business || newCustomerName.trim() === "") return;
    try {
      const body = await api<{ customer: CustomerDto }>(`/api/businesses/${business.id}/customers`, {
        method: "POST",
        body: JSON.stringify({ name: newCustomerName, phone: newCustomerPhone }),
      });
      setCustomers((current) => [...current, body.customer]);
      setCustomerId(body.customer.id);
      setCustomerSheet(false);
      setNewCustomerName("");
      setNewCustomerPhone("");
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error));
    }
  };

  const money = (value: bigint) => formatMoney(value, currency);

  return (
    <>
      <div className="mb-4 text-[12px] text-muted">
        <Link href="/sales" className="inline-flex items-center gap-1 hover:text-ink">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> {t("sales.title")}
        </Link>
      </div>

      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="display text-[26px] font-semibold tracking-[-0.028em] text-ink">{t("sales.new.title")}</h1>
          <p className="mt-1 text-[12.5px] text-muted">
            {invoice?.number ?? t("sales.status.draft")} · {currency}
          </p>
        </div>
        {!invoice ? (
          <div className="flex gap-2">
            <Button onClick={() => save(false)} disabled={saving}>
              {t("sales.new.saveDraft")}
            </Button>
            <Button variant="primary" icon={Check} onClick={() => save(true)} disabled={saving}>
              {saving ? t("sales.new.saving") : t("sales.new.saveSend")}
            </Button>
          </div>
        ) : null}
      </div>

      {invoice ? (
        <div className="rise mb-4 flex flex-wrap items-center gap-3 rounded-[14px] border border-[color-mix(in_oklab,var(--good)_28%,var(--line))] bg-[var(--good-soft)] px-4 py-3">
          <span className="grid h-7 w-7 place-items-center rounded-full bg-[var(--surface)] text-[var(--good)]">
            <Check className="h-4 w-4" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[12.5px] font-semibold text-ink">
              {t("sales.new.finalized", { number: invoice.number ?? "" })} · {invoice.totalsLabel.total}
            </p>
            <p className="text-[11.5px] text-ink-2">{t("sales.detail.balance")}: {invoice.totalsLabel.balance}</p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => setPayOpen(true)}>
              {t("sales.new.takePayment")}
            </Button>
            <Button size="sm" variant="primary" onClick={() => router.push(`/sales/${invoice.id}`)}>
              {t("sales.col.number")}
            </Button>
          </div>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <Card>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("sales.new.customer")} htmlFor="customer">
                <div className="flex gap-2">
                  <select
                    id="customer"
                    className="input select"
                    value={customerId}
                    onChange={(event) => setCustomerId(event.target.value)}
                  >
                    <option value="">{t("sales.new.walkIn")}</option>
                    {customers.map((customer) => (
                      <option key={customer.id} value={customer.id}>
                        {customer.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setCustomerSheet(true)}
                    className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-[10px] border border-line bg-[var(--surface)] text-ink-2 hover:border-[var(--line-strong)]"
                    aria-label={t("sales.new.addCustomer")}
                  >
                    <UserPlus className="h-4 w-4" aria-hidden />
                  </button>
                </div>
              </Field>
              <Field label={t("sales.new.issueDate")} htmlFor="issue-date">
                <Input id="issue-date" type="date" value={issueDate} onChange={(event) => setIssueDate(event.target.value)} />
              </Field>
              <Field label={t("sales.new.dueDate")} htmlFor="due-date">
                <Input id="due-date" type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
              </Field>
            </div>
          </Card>

          <Card pad={false}>
            <div className="border-b border-line p-3">
              <label className="label" htmlFor="product-search">
                {t("sales.new.addItem")}
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden />
                <Input
                  id="product-search"
                  value={search}
                  className="ps-9"
                  placeholder={t("sales.new.searchItem")}
                  autoComplete="off"
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && results[0]) {
                      event.preventDefault();
                      addProduct(results[0]);
                    }
                  }}
                />
              </div>
              {searching ? <p className="mt-1 text-[11px] text-muted">{t("detail.loading")}</p> : null}
              {results.length > 0 ? (
                <div className="mt-2 max-h-[220px] overflow-y-auto rounded-[10px] border border-line">
                  {results.map((product) => (
                    <button
                      key={product.id}
                      type="button"
                      onClick={() => addProduct(product)}
                      className="flex w-full items-center justify-between gap-3 border-b border-line px-3 py-2 text-start last:border-b-0 hover:bg-[var(--surface-2)]"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[12.5px] font-medium text-ink">{product.name}</span>
                        <span className="block text-[10.5px] text-muted">{product.sku || "—"}</span>
                      </span>
                      <span className="tnum text-[12px] text-ink">{money(BigInt(product.priceMinor))}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            {lines.length === 0 ? (
              <p className="p-6 text-center text-[12.5px] text-muted">{t("sales.new.noLines")}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t("sales.new.description")}</th>
                      <th className="w-[90px]">{t("sales.new.quantity")}</th>
                      <th className="num">{t("sales.new.price")}</th>
                      <th className="num">{t("sales.new.taxLabel")}</th>
                      <th className="num">{t("sales.new.amount")}</th>
                      <th className="w-8" />
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line, index) => {
                      const lineTotal = totals?.lines[index];
                      return (
                        <tr key={line.key}>
                          <td>
                            <Input
                              value={line.description}
                              aria-label={t("sales.new.description")}
                              onChange={(event) => updateLine(line.key, { description: event.target.value })}
                              className="h-8"
                            />
                          </td>
                          <td>
                            <Input
                              value={line.quantity}
                              inputMode="decimal"
                              aria-label={t("sales.new.quantity")}
                              onChange={(event) => updateLine(line.key, { quantity: event.target.value })}
                              className="h-8 tnum"
                            />
                          </td>
                          <td>
                            <Input
                              value={(Number(line.unitPriceMinor) / 100).toString()}
                              inputMode="decimal"
                              aria-label={t("sales.new.price")}
                              onChange={(event) => {
                                try {
                                  updateLine(line.key, { unitPriceMinor: parseMoney(event.target.value, currency).toString() });
                                } catch {
                                  updateLine(line.key, { unitPriceMinor: "0" });
                                }
                              }}
                              className="h-8 tnum text-end"
                            />
                          </td>
                          <td className="num text-muted">{(line.taxRateBp / 100).toFixed(line.taxRateBp % 100 === 0 ? 0 : 2)}%</td>
                          <td className="num tnum">{lineTotal ? money(lineTotal.totalMinor) : "—"}</td>
                          <td>
                            <button
                              type="button"
                              className="icon-btn h-7 w-7 text-muted hover:text-[var(--bad)]"
                              aria-label={`${t("sales.new.remove")} ${line.description}`}
                              onClick={() => setLines((current) => current.filter((entry) => entry.key !== line.key))}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <div className="border-t border-line p-3">
              <Button size="sm" icon={Plus} onClick={() => setLines((current) => [...current, newLine()])}>
                {t("sales.new.addItem")}
              </Button>
            </div>
          </Card>

          <Card>
            <Field label={t("sales.new.note")} htmlFor="note">
              <textarea
                id="note"
                className="input textarea"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                rows={3}
              />
            </Field>
          </Card>
        </div>

        <div className="lg:sticky lg:top-[74px] lg:self-start">
          <Card>
            <h2 className="text-[13.5px] font-semibold text-ink">{t("sales.new.total")}</h2>
            <dl className="mt-3 space-y-2 border-b border-line pb-3 text-[12.5px]">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">{t("sales.new.subtotal")}</dt>
                <dd className="tnum text-ink">{totals ? money(totals.subtotalMinor) : "—"}</dd>
              </div>
              {totals && totals.discountMinor > 0n ? (
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">{t("sales.new.discount")}</dt>
                  <dd className="tnum text-ink">−{money(totals.discountMinor)}</dd>
                </div>
              ) : null}
              {totals?.taxes.map((tax) => (
                <div key={`${tax.rateBp}-${tax.name}`} className="flex justify-between gap-3">
                  <dt className="text-muted">
                    {tax.name || t("sales.new.taxLabel")} {(tax.rateBp / 100).toFixed(tax.rateBp % 100 === 0 ? 0 : 2)}%
                  </dt>
                  <dd className="tnum text-ink">{money(tax.taxMinor)}</dd>
                </div>
              ))}
            </dl>
            <div className="flex items-baseline justify-between py-3">
              <span className="text-[12.5px] font-medium text-ink">{t("sales.new.total")}</span>
              <span className="tnum text-[22px] font-semibold tracking-[-0.03em] text-ink">
                {totals ? money(totals.totalMinor) : "—"}
              </span>
            </div>
            <p className="text-[10.5px] leading-relaxed text-muted">
              {t("sales.new.saveSend")} · {currency}
            </p>
            <div className="mt-3 space-y-2">
              <Button block variant="primary" icon={Check} onClick={() => save(true)} disabled={saving || Boolean(invoice)}>
                {saving ? t("sales.new.saving") : t("sales.new.saveSend")}
              </Button>
              <Button block onClick={() => save(false)} disabled={saving || Boolean(invoice)}>
                {t("sales.new.saveDraft")}
              </Button>
            </div>
          </Card>
        </div>
      </div>

      <Sheet
        open={customerSheet}
        onClose={() => setCustomerSheet(false)}
        title={t("sales.new.addCustomer")}
        footer={
          <div className="flex gap-2">
            <Button block onClick={() => setCustomerSheet(false)}>
              {t("detail.back")}
            </Button>
            <Button block variant="primary" onClick={quickAddCustomer}>
              {t("sales.new.addCustomer")}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Field label={t("quickAdd.customerName")} htmlFor="quick-name">
            <Input id="quick-name" value={newCustomerName} onChange={(event) => setNewCustomerName(event.target.value)} autoFocus />
          </Field>
          <Field label={t("quickAdd.phone")} htmlFor="quick-phone">
            <Input id="quick-phone" type="tel" value={newCustomerPhone} onChange={(event) => setNewCustomerPhone(event.target.value)} />
          </Field>
        </div>
      </Sheet>

      <Sheet
        open={payOpen}
        onClose={() => setPayOpen(false)}
        title={t("sales.new.takePayment")}
        description={invoice ? `${invoice.number ?? ""} · ${invoice.totalsLabel.balance}` : undefined}
        footer={
          <div className="flex gap-2">
            <Button block onClick={() => setPayOpen(false)}>
              {t("detail.back")}
            </Button>
            <Button block variant="primary" onClick={recordPayment}>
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
            <Input id="pay-amount" inputMode="decimal" className="tnum" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </Field>
          <p className="text-[11px] text-muted">{t("sales.new.paymentSaved")}</p>
        </div>
      </Sheet>

      {loading ? <Badge tone="neutral">{t("detail.loading")}</Badge> : null}
    </>
  );
}
