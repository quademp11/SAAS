"use client";

import Link from "next/link";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Download,
  FileText,
  Minus,
  Plus,
  Printer,
  Search,
  Share2,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  Badge,
  Button,
  Card,
  Field,
  Input,
  Segmented,
  Sheet,
  toast,
} from "@/components/ui";
import { customers, invoiceLines, products, type Product } from "@/lib/data";
import { lineTax, money } from "@/lib/money";

type Line = {
  id: string;
  name: string;
  sku: string;
  qty: number;
  price: number;
  discountPct: number;
  taxBp: number;
};

type Method = "Cash" | "Card" | "Bank transfer" | "On account";

const initialLines: Line[] = invoiceLines.map((line) => ({
  id: line.id,
  name: line.product,
  sku: line.sku,
  qty: line.qty,
  price: line.price,
  discountPct: line.discount,
  taxBp: line.taxBp,
}));

function compute(entries: Line[]) {
  return entries.reduce(
    (totals, line) => {
      const base = Math.round(line.qty * line.price);
      const discount = Math.round((base * line.discountPct) / 100);
      const taxable = base - discount;
      const tax = lineTax(taxable, line.taxBp);
      return {
        subtotal: totals.subtotal + base,
        discount: totals.discount + discount,
        tax: totals.tax + tax,
        total: totals.total + taxable + tax,
      };
    },
    { subtotal: 0, discount: 0, tax: 0, total: 0 },
  );
}

export default function NewSalePage() {
  const [lines, setLines] = useState<Line[]>(initialLines);
  const [customer, setCustomer] = useState(customers[2]);
  const [customerOpen, setCustomerOpen] = useState(false);
  const [productOpen, setProductOpen] = useState(false);
  const [productQuery, setProductQuery] = useState("");
  const [payOpen, setPayOpen] = useState(false);
  const [method, setMethod] = useState<Method>("Cash");
  const [paid, setPaid] = useState<number | null>(null);
  const [saved, setSaved] = useState(false);

  const totals = useMemo(() => compute(lines), [lines]);
  const paidAmount = paid ?? totals.total;
  const balance = Math.max(0, totals.total - paidAmount);

  const updateLine = (id: string, patch: Partial<Line>) => {
    setLines((current) => current.map((line) => (line.id === id ? { ...line, ...patch } : line)));
  };

  const addProduct = (product: Product) => {
    const existing = lines.find((line) => line.sku === product.sku);
    if (existing) {
      updateLine(existing.id, { qty: existing.qty + 1 });
      toast(`${product.name} quantity increased`);
    } else {
      setLines((current) => [
        ...current,
        {
          id: `li-${product.id}-${Date.now()}`,
          name: product.name,
          sku: product.sku,
          qty: 1,
          price: product.price,
          discountPct: 0,
          taxBp: 500,
        },
      ]);
      toast(`${product.name} added`);
    }
    setProductOpen(false);
    setProductQuery("");
  };

  const filteredProducts = products.filter((product) =>
    `${product.name} ${product.sku}`.toLowerCase().includes(productQuery.toLowerCase()),
  );

  const reset = () => {
    setLines(initialLines);
    setSaved(false);
    setPaid(null);
  };

  return (
    <>
      <div className="mb-4 flex items-center gap-2 text-[12px] text-muted">
        <Link href="/dashboard" className="inline-flex items-center gap-1 hover:text-ink">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Dashboard
        </Link>
        <span aria-hidden>/</span>
        <span>Sales</span>
      </div>

      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="display text-[26px] font-semibold tracking-[-0.028em] text-ink lg:text-[30px]">New sale</h1>
            <Badge tone={saved ? "good" : "neutral"} dot>
              {saved ? "Saved" : "Draft"}
            </Badge>
          </div>
          <p className="mt-1 text-[12.5px] text-muted">
            Invoice INV-2026-0147 · {saved ? "Posted to the ledger" : "Nothing is posted until you save"}
          </p>
        </div>
        <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
          <Button icon={FileText} className="hidden sm:inline-flex">
            Preview PDF
          </Button>
          <Button variant="ghost" onClick={() => toast("Draft saved. Pick it up from Sales → Drafts.")}>
            Save draft
          </Button>
        </div>
      </div>

      {saved ? (
        <div className="rise mb-4 flex flex-wrap items-center gap-3 rounded-[14px] border border-[color-mix(in_oklab,var(--good)_28%,var(--line))] bg-[var(--good-soft)] px-4 py-3">
          <span className="grid h-7 w-7 place-items-center rounded-full bg-[var(--surface)] text-[var(--good)]">
            <Check className="h-4 w-4" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[12.5px] font-semibold text-ink" data-testid="invoice-saved">
              Invoice INV-2026-0147 saved for {customer.name}
            </p>
            <p className="text-[11.5px] text-ink-2">
              {money(totals.total)} · {balance === 0 ? "paid in full" : `${money(balance)} on account`} · PDF ready
            </p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" icon={Share2} onClick={() => toast("Share link copied to clipboard")}>
              Share
            </Button>
            <Button size="sm" icon={Printer} onClick={() => toast("Print view opened")}>
              Print
            </Button>
            <Button size="sm" variant="primary" onClick={reset}>
              New sale
            </Button>
          </div>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <Card>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="relative">
                <span className="label">Customer</span>
                <button
                  onClick={() => setCustomerOpen((open) => !open)}
                  className="flex h-[38px] w-full items-center gap-2 rounded-[10px] border border-line bg-[var(--surface)] px-2.5 text-start transition-colors hover:border-[var(--line-strong)]"
                  aria-expanded={customerOpen}
                  aria-haspopup="listbox"
                >
                  <span className="avatar avatar-accent h-6 w-6 text-[10px]">{customer.initials}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{customer.name}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-muted" aria-hidden />
                </button>
                {customerOpen ? (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setCustomerOpen(false)} />
                    <div
                      className="absolute inset-x-0 top-[calc(100%+6px)] z-50 overflow-hidden rounded-[12px] border border-line bg-[var(--surface)] p-1 shadow-[var(--shadow-3)]"
                      role="listbox"
                    >
                      {customers.map((option) => (
                        <button
                          key={option.id}
                          role="option"
                          aria-selected={option.id === customer.id}
                          onClick={() => {
                            setCustomer(option);
                            setCustomerOpen(false);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-[8px] px-2 py-2 text-start hover:bg-[var(--surface-2)]"
                        >
                          <span className="avatar h-6 w-6 text-[10px]">{option.initials}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[12.5px] text-ink">{option.name}</span>
                            <span className="block text-[10.5px] text-muted">{option.phone}</span>
                          </span>
                          {option.id === customer.id ? <Check className="h-3.5 w-3.5 text-[var(--accent)]" /> : null}
                        </button>
                      ))}
                      <button
                        onClick={() => {
                          setCustomerOpen(false);
                          toast("Quick-add customer opens without losing this invoice");
                        }}
                        className="mt-1 flex w-full items-center gap-2 rounded-[8px] border-t border-line px-2 py-2 text-[12px] font-medium text-[var(--accent-soft-ink)]"
                      >
                        <UserPlus className="h-3.5 w-3.5" aria-hidden /> Add a new customer
                      </button>
                    </div>
                  </>
                ) : null}
              </div>

              <Field label="Payment terms">
                <Segmented
                  options={[
                    { value: "due", label: "Due now" },
                    { value: "net15", label: "Net 15" },
                    { value: "net30", label: "Net 30" },
                  ]}
                  value="due"
                  onChange={() => toast("Due date updated")}
                />
              </Field>

              <Field label="Invoice date" htmlFor="invoice-date" hint="Business time zone · Asia/Dubai">
                <Input id="invoice-date" defaultValue="1 Dec 2026" readOnly />
              </Field>
              <Field label="Due date" htmlFor="due-date" hint="Due on receipt">
                <Input id="due-date" defaultValue="1 Dec 2026" readOnly />
              </Field>
            </div>
          </Card>

          <Card pad={false} className="overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-4 pb-3 pt-4">
              <div>
                <h2 className="text-[13.5px] font-semibold text-ink">Items</h2>
                <p className="text-[11.5px] text-muted">{lines.length} lines · VAT 5% applied per line</p>
              </div>
              <Button size="sm" icon={Plus} onClick={() => setProductOpen(true)}>
                Add item
              </Button>
            </div>

            <div className="hidden sm:block">
              <table className="table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th className="num w-[92px]">Qty</th>
                    <th className="num">Price</th>
                    <th className="num w-[72px]">Disc</th>
                    <th className="num">VAT</th>
                    <th className="num">Amount</th>
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line) => {
                    const base = Math.round(line.qty * line.price);
                    const discount = Math.round((base * line.discountPct) / 100);
                    const taxable = base - discount;
                    const tax = lineTax(taxable, line.taxBp);
                    return (
                      <tr key={line.id}>
                        <td>
                          <div className="strong text-[12.5px]">{line.name}</div>
                          <div className="text-[10.5px] text-muted">{line.sku}</div>
                        </td>
                        <td className="num">
                          <div className="inline-flex items-center rounded-[7px] border border-line">
                            <button
                              className="grid h-7 w-6 place-items-center text-muted hover:text-ink"
                              onClick={() => updateLine(line.id, { qty: Math.max(1, line.qty - 1) })}
                              aria-label={`Decrease ${line.name} quantity`}
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <span className="tnum w-7 text-center text-[12px] text-ink">{line.qty}</span>
                            <button
                              className="grid h-7 w-6 place-items-center text-muted hover:text-ink"
                              onClick={() => updateLine(line.id, { qty: line.qty + 1 })}
                              aria-label={`Increase ${line.name} quantity`}
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          </div>
                        </td>
                        <td className="num tnum">{money(line.price)}</td>
                        <td className="num">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={line.discountPct}
                            onChange={(event) =>
                              updateLine(line.id, {
                                discountPct: Math.min(100, Math.max(0, Number(event.target.value) || 0)),
                              })
                            }
                            className="tnum h-7 w-12 rounded-[6px] border border-transparent bg-transparent px-1 text-end text-[12px] text-ink hover:border-line focus:border-[var(--accent)] focus:bg-[var(--surface)] focus:outline-none"
                            aria-label={`${line.name} discount percent`}
                          />
                        </td>
                        <td className="num tnum text-muted">{money(tax)}</td>
                        <td className="num tnum font-medium">{money(taxable + tax)}</td>
                        <td>
                          <button
                            className="icon-btn h-7 w-7 text-muted hover:text-[var(--bad)]"
                            onClick={() => setLines((current) => current.filter((entry) => entry.id !== line.id))}
                            aria-label={`Remove ${line.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="sm:hidden">
              {lines.map((line) => {
                const base = Math.round(line.qty * line.price);
                const discount = Math.round((base * line.discountPct) / 100);
                const taxable = base - discount;
                const tax = lineTax(taxable, line.taxBp);
                return (
                  <div key={line.id} className="border-t border-line px-4 py-3 first:border-t-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-medium text-ink">{line.name}</div>
                        <div className="text-[10.5px] text-muted">
                          {line.sku} · VAT 5%{line.discountPct > 0 ? ` · ${line.discountPct}% off` : ""}
                        </div>
                      </div>
                      <div className="tnum shrink-0 text-[12.5px] font-semibold text-ink">{money(taxable + tax)}</div>
                    </div>
                    <div className="mt-2 flex items-center justify-between">
                      <div className="inline-flex items-center rounded-[7px] border border-line">
                        <button
                          className="grid h-7 w-7 place-items-center text-muted"
                          onClick={() => updateLine(line.id, { qty: Math.max(1, line.qty - 1) })}
                          aria-label={`Decrease ${line.name} quantity`}
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="tnum w-7 text-center text-[12px]">{line.qty}</span>
                        <button
                          className="grid h-7 w-7 place-items-center text-muted"
                          onClick={() => updateLine(line.id, { qty: line.qty + 1 })}
                          aria-label={`Increase ${line.name} quantity`}
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="tnum text-[11.5px] text-muted">{money(line.price)} each</span>
                        <button
                          className="icon-btn h-7 w-7 text-muted hover:text-[var(--bad)]"
                          onClick={() => setLines((current) => current.filter((entry) => entry.id !== line.id))}
                          aria-label={`Remove ${line.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="border-t border-line p-3">
              <button
                onClick={() => setProductOpen(true)}
                className="flex w-full items-center justify-center gap-1.5 rounded-[9px] border border-dashed border-[var(--line-strong)] py-2 text-[12px] font-medium text-muted transition-colors hover:border-[var(--accent)] hover:text-[var(--accent-soft-ink)]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden /> Add another item
              </button>
            </div>
          </Card>

          <Card>
            <Field label="Note on the invoice" htmlFor="note">
              <input
                id="note"
                className="input textarea"
                placeholder="Delivery on Thursday, thank you."
              />
            </Field>
          </Card>
        </div>

        <div className="lg:sticky lg:top-[74px] lg:self-start">
          <Card className="lg:shadow-[var(--shadow-2)]">
            <h2 className="text-[13.5px] font-semibold text-ink">Summary</h2>
            <p className="mt-0.5 text-[11.5px] text-muted">INV-2026-0147 · AED</p>

            <dl className="mt-4 space-y-2.5 border-b border-line pb-4 text-[12.5px]">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Subtotal</dt>
                <dd className="tnum text-ink">{money(totals.subtotal)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Line discounts</dt>
                <dd className="tnum text-ink">−{money(totals.discount)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">VAT 5%</dt>
                <dd className="tnum text-ink">{money(totals.tax)}</dd>
              </div>
            </dl>

            <div className="flex items-baseline justify-between py-4">
              <span className="text-[12.5px] font-medium text-ink">Total</span>
              <span className="tnum text-[24px] font-semibold tracking-[-0.03em] text-ink" data-testid="invoice-total">
                {money(totals.total)}
              </span>
            </div>

            <div className="space-y-2.5 rounded-[11px] bg-[var(--surface-2)] p-3 text-[12px]">
              <div className="flex justify-between gap-3">
                <span className="text-muted">Paid now</span>
                <span className="tnum font-medium text-ink">{money(paidAmount)}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-muted">Balance</span>
                <span className="tnum font-medium text-ink">{money(balance)}</span>
              </div>
              {balance > 0 ? <Badge tone="warn">Goes to the udhaar ledger</Badge> : <Badge tone="good">Paid in full</Badge>}
            </div>

            <div className="mt-4 space-y-2">
              <Button
                variant="primary"
                size="lg"
                block
                icon={Check}
                onClick={() => {
                  setSaved(true);
                  toast("Invoice saved · ledger posted", { actionLabel: "Undo" });
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
              >
                Save & send
              </Button>
              <Button block onClick={() => setPayOpen(true)}>
                Take a payment
              </Button>
              <p className="pt-1 text-center text-[10.5px] leading-relaxed text-muted">
                Saving posts a balanced journal entry. A posted invoice can be voided, never edited.
              </p>
            </div>
          </Card>


        </div>
      </div>

      <div
        data-mobile-actionbar
        className="fixed inset-x-0 bottom-[60px] z-30 border-t border-line bg-[color-mix(in_oklab,var(--surface)_92%,transparent)] px-4 py-2.5 backdrop-blur lg:hidden"
      >
        <div className="mx-auto flex max-w-md items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[10px] uppercase tracking-[0.06em] text-muted">Total</div>
            <div className="tnum text-[17px] font-semibold text-ink">{money(totals.total)}</div>
          </div>
          <Button
            variant="primary"
            onClick={() => {
              setSaved(true);
              toast("Invoice saved · ledger posted");
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          >
            Save & send
          </Button>
        </div>
      </div>

      <Sheet open={productOpen} onClose={() => setProductOpen(false)} title="Add an item" description="Search your catalog or add something new">
        <div className="relative mb-3">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden />
          <input
            value={productQuery}
            onChange={(event) => setProductQuery(event.target.value)}
            className="input ps-9"
            placeholder="Product name or SKU"
            autoFocus
          />
        </div>
        <div className="max-h-[46vh] space-y-1 overflow-y-auto">
          {filteredProducts.map((product) => (
            <button
              key={product.id}
              onClick={() => addProduct(product)}
              className="flex w-full items-center gap-3 rounded-[9px] px-2 py-2 text-start transition-colors hover:bg-[var(--surface-2)]"
            >
              <span className="grid h-8 w-8 place-items-center rounded-[8px] bg-[var(--surface-2)] text-muted">
                <span className="text-[10px] font-semibold uppercase">{product.category.slice(0, 2)}</span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium text-ink">{product.name}</span>
                <span className="block text-[10.5px] text-muted">
                  {product.sku} · {product.stock} {product.unit} on hand
                </span>
              </span>
              <span className="tnum text-[12px] font-medium text-ink">{money(product.price)}</span>
            </button>
          ))}
          {filteredProducts.length === 0 ? (
            <div className="px-3 py-8 text-center text-[12px] text-muted">
              No product matches. Add it to the catalog first.
            </div>
          ) : null}
        </div>
        <button
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-[9px] border border-dashed border-[var(--line-strong)] py-2.5 text-[12px] font-medium text-muted"
          onClick={() => toast("New product form opens here, keeping this invoice intact")}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden /> Create a new product
        </button>
      </Sheet>

      <Sheet
        open={payOpen}
        onClose={() => setPayOpen(false)}
        title="Take a payment"
        description={`Invoice INV-2026-0147 · ${customer.name}`}
        footer={
          <div className="flex gap-2">
            <Button block onClick={() => setPayOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              block
              onClick={() => {
                setPaid(totals.total);
                setPayOpen(false);
                toast(`${money(totals.total)} recorded as ${method.toLowerCase()}`);
              }}
            >
              Record payment
            </Button>
          </div>
        }
      >
        <div className="mb-4 flex items-baseline justify-between">
          <span className="text-[12.5px] text-muted">Amount due</span>
          <span className="tnum text-[22px] font-semibold tracking-[-0.03em] text-ink">{money(totals.total)}</span>
        </div>
        <Field label="Payment method">
          <div className="flex flex-wrap gap-2">
            {(["Cash", "Card", "Bank transfer", "On account"] as Method[]).map((option) => (
              <button
                key={option}
                onClick={() => setMethod(option)}
                className={`rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors ${
                  method === option
                    ? "border-transparent bg-[var(--accent)] text-[var(--accent-ink)]"
                    : "border-line bg-[var(--surface)] text-ink-2 hover:border-[var(--line-strong)]"
                }`}
              >
                {option}
              </button>
            ))}
          </div>
        </Field>
        <div className="mt-4">
          <Field label="Amount received" hint="Leave the full amount to settle this invoice">
            <Input
              type="number"
              defaultValue={(totals.total / 100).toFixed(2)}
              className="input-lg tnum"
              onChange={(event) => setPaid(Math.round((Number(event.target.value) || 0) * 100))}
            />
          </Field>
        </div>
        <button
          className="mt-3 text-[11.5px] font-semibold text-[var(--accent-soft-ink)]"
          onClick={() => setPaid(totals.total)}
        >
          Mark fully paid
        </button>
      </Sheet>
    </>
  );
}
