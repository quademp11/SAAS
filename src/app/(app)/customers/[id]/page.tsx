"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  MessageCircle,
  Phone,
  Plus,
  Send,
  Wallet,
} from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, Field, Input, Progress, SectionTitle, Sheet, toast } from "@/components/ui";
import { ageing, customers, ledger, type LedgerEntry } from "@/lib/data";
import { money, percent } from "@/lib/money";

const openInvoices = [
  { id: "INV-2026-0140", date: "04 Nov", amount: 253_000 },
  { id: "INV-2026-0146", date: "14 Nov", amount: 589_000 },
];

export default function CustomerLedgerPage() {
  const params = useParams<{ id: string }>();
  const customer = customers.find((entry) => entry.id === params?.id) ?? customers[0];
  const [entries, setEntries] = useState<LedgerEntry[]>(ledger);
  const [balance, setBalance] = useState(customer.balance);
  const [payOpen, setPayOpen] = useState(false);
  const [amount, setAmount] = useState(customer.balance);
  const [method, setMethod] = useState("Cash");

  const utilisation = balance / customer.creditLimit;

  const recordPayment = () => {
    if (amount <= 0) return;
    const nextBalance = Math.max(0, balance - amount);
    setEntries((current) => [
      {
        id: `p-${Date.now()}`,
        date: "01 Dec 2026",
        description: "Payment received",
        reference: method,
        credit: amount,
        balance: nextBalance,
      },
      ...current,
    ]);
    setBalance(nextBalance);
    setPayOpen(false);
    setAmount(nextBalance);
    toast(`${money(amount)} received from ${customer.name}`);
  };

  return (
    <>
      <div className="mb-4 flex items-center gap-2 text-[12px] text-muted">
        <Link href="/dashboard" className="inline-flex items-center gap-1 hover:text-ink">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Dashboard
        </Link>
        <span aria-hidden>/</span>
        <Link href="/customers/c-1042" className="hover:text-ink">
          Customers
        </Link>
      </div>

      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="avatar avatar-accent h-12 w-12 text-[15px]">{customer.initials}</span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="display text-[24px] font-semibold tracking-[-0.028em] text-ink lg:text-[28px]">
                {customer.name}
              </h1>
              <Badge tone="neutral">{customer.terms}</Badge>
            </div>
            <p className="mt-0.5 text-[12px] text-muted">
              {customer.phone} · {customer.address} · Customer since {customer.since}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button icon={Phone} onClick={() => toast(`Calling ${customer.phone}`)} className="hidden sm:inline-flex">
            Call
          </Button>
          <Button icon={MessageCircle} onClick={() => toast("WhatsApp opened with the balance message")}>
            WhatsApp
          </Button>
          <Button variant="primary" icon={Plus} onClick={() => setPayOpen(true)}>
            Receive payment
          </Button>
        </div>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-[1.15fr_1.85fr]">
        <Card className="self-start">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-[12.5px] font-medium text-muted">Outstanding balance</div>
              <div
                className="tnum mt-1.5 text-[32px] font-semibold leading-none tracking-[-0.035em] text-ink"
                data-testid="customer-balance"
              >
                {money(balance)}
              </div>
            </div>
            <span className="grid h-9 w-9 place-items-center rounded-[10px] bg-[var(--accent-soft)] text-[var(--accent-soft-ink)]">
              <Wallet className="h-4 w-4" aria-hidden />
            </span>
          </div>
          <div className="mt-5">
            <div className="flex items-center justify-between text-[11px] text-muted">
              <span>Credit limit {money(customer.creditLimit, { whole: true })}</span>
              <span className="tnum">{percent(utilisation)} used</span>
            </div>
            <Progress value={utilisation} className="mt-1.5" />
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              {balance > 0
                ? `${money(customer.creditLimit - balance, { whole: true })} still available on this account.`
                : "Nothing outstanding. The account is clear."}
            </p>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 border-t border-line pt-4">
            {ageing.map((bucket) => (
              <div key={bucket.label} className="rounded-[9px] bg-[var(--surface-2)] px-2.5 py-2">
                <div className="text-[10.5px] text-muted">{bucket.label}</div>
                <div className={`tnum mt-0.5 text-[12.5px] font-semibold ${bucket.value > 0 ? "text-ink" : "text-muted"}`}>
                  {money(bucket.value, { whole: true })}
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card pad={false} className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 pb-3 pt-5">
            <SectionTitle title="Ledger" hint="Newest first · running balance" />
            <div className="flex items-center gap-2">
              <Button size="sm" icon={FileSpreadsheet} onClick={() => toast("Statement exported to Excel")}>
                Excel
              </Button>
              <Button size="sm" icon={Download} onClick={() => toast("Statement PDF generated")}>
                PDF
              </Button>
            </div>
          </div>

          <div className="table-wrap hidden sm:block" tabIndex={0} role="region" aria-label="Customer ledger entries">
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Description</th>
                  <th className="num">Debit</th>
                  <th className="num">Credit</th>
                  <th className="num">Balance</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="whitespace-nowrap">{entry.date}</td>
                    <td>
                      <div className="strong text-[12.5px]">{entry.description}</div>
                      {entry.reference ? <div className="text-[10.5px] text-muted">{entry.reference}</div> : null}
                    </td>
                    <td className="num tnum">{entry.debit ? money(entry.debit) : "—"}</td>
                    <td className="num tnum text-[var(--good)]">{entry.credit ? money(entry.credit) : "—"}</td>
                    <td className="num tnum font-semibold">{money(entry.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="sm:hidden">
            {entries.map((entry) => (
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
                    <div className="tnum text-[12.5px] font-semibold text-ink">{money(entry.balance)}</div>
                    <div className="tnum text-[10.5px] text-muted">
                      {entry.credit ? `−${money(entry.credit, { whole: true })}` : `+${money(entry.debit ?? 0, { whole: true })}`}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between border-t border-line px-5 py-3 text-[11.5px] text-muted">
            <span>{entries.length} entries this statement</span>
            <span className="tnum font-medium text-ink">Closing {money(balance)}</span>
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <SectionTitle title="Send a reminder" hint="Plain text, no template needed" />
          <div className="mt-4 rounded-[12px] rounded-ss-[4px] bg-[var(--surface-2)] p-3 text-[12px] leading-relaxed text-ink-2">
            Assalam-o-Alaikum {customer.name.split(" ")[0]}, a gentle reminder that {money(balance)} is outstanding on
            your account at Marwa Trading. You can pay by cash, card or bank transfer. JazakAllah.
          </div>
          <div className="mt-3 flex gap-2">
            <Button size="sm" block icon={MessageCircle} onClick={() => toast("Reminder opened in WhatsApp")}>
              WhatsApp
            </Button>
            <Button size="sm" block icon={Send} onClick={() => toast("Reminder emailed to " + customer.phone)}>
              Email
            </Button>
          </div>
        </Card>

        <Card>
          <SectionTitle title="Customer details" hint="Owner-managed contact record" />
          <dl className="mt-3 space-y-2.5 text-[12px]">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Phone</dt>
              <dd className="text-ink">{customer.phone}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Address</dt>
              <dd className="text-end text-ink">{customer.address}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Payment terms</dt>
              <dd className="text-ink">{customer.terms}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Credit limit</dt>
              <dd className="tnum text-ink">{money(customer.creditLimit, { whole: true })}</dd>
            </div>
          </dl>
          <button className="mt-3 flex items-center gap-1 text-[11.5px] font-semibold text-[var(--accent-soft-ink)] hover:opacity-75">
            Edit details <ArrowUpRight className="h-3 w-3" aria-hidden />
          </button>
        </Card>

        <Card className="bg-[linear-gradient(160deg,var(--surface),var(--surface-2))]">
          <SectionTitle title="Open invoices" hint="Allocate a payment oldest first" />
          <ul className="mt-3 space-y-2.5">
            {openInvoices.map((invoice) => (
              <li key={invoice.id} className="flex items-center justify-between gap-2 rounded-[9px] border border-line bg-[var(--surface)] px-2.5 py-2">
                <div>
                  <div className="tnum text-[12px] font-medium text-ink">{invoice.id}</div>
                  <div className="text-[10.5px] text-muted">{invoice.date}</div>
                </div>
                <div className="tnum text-[12px] font-semibold text-ink">{money(invoice.amount, { whole: true })}</div>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex items-center gap-1.5 text-[11px] text-muted">
            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--good)]" aria-hidden />
            Payments apply to the oldest invoice first. You can change the split.
          </div>
        </Card>
      </div>

      <Sheet
        open={payOpen}
        onClose={() => setPayOpen(false)}
        title="Receive payment"
        description={`${customer.name} · outstanding ${money(balance)}`}
        footer={
          <div className="flex gap-2">
            <Button block onClick={() => setPayOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" block onClick={recordPayment}>
              Receive {money(amount || 0, { whole: true })}
            </Button>
          </div>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount" htmlFor="pay-amount">
            <Input
              id="pay-amount"
              type="number"
              className="input-lg tnum"
              value={(amount / 100).toFixed(2)}
              onChange={(event) => setAmount(Math.round((Number(event.target.value) || 0) * 100))}
            />
          </Field>
          <Field label="Method" htmlFor="pay-method">
            <select
              id="pay-method"
              className="input input-lg select"
              value={method}
              onChange={(event) => setMethod(event.target.value)}
            >
              <option>Cash</option>
              <option>Card</option>
              <option>Bank transfer</option>
            </select>
          </Field>
        </div>

        <div className="mt-4 rounded-[11px] border border-line">
          <div className="border-b border-line px-3 py-2 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted">
            Allocation
          </div>
          {openInvoices.map((invoice) => {
            const applied = Math.min(amount, invoice.amount);
            return (
              <div key={invoice.id} className="flex items-center gap-3 border-b border-line px-3 py-2.5 last:border-b-0">
                <span className="grid h-4 w-4 place-items-center rounded-[4px] border border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]">
                  <CheckCircle2 className="h-3 w-3" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="tnum text-[12px] font-medium text-ink">{invoice.id}</div>
                  <div className="text-[10.5px] text-muted">Due {invoice.date}</div>
                </div>
                <div className="tnum text-[11.5px] text-muted">{money(invoice.amount, { whole: true })}</div>
                <div className="tnum w-20 text-end text-[12px] font-medium text-ink">
                  {money(Math.min(applied, invoice.amount), { whole: true })}
                </div>
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-muted">
          {amount > balance ? "The extra amount becomes a customer credit." : "Unallocated amounts stay as an on-account credit."}{" "}
          This writes a payment and a ledger entry in one transaction.
        </p>
      </Sheet>
    </>
  );
}
