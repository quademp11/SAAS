import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/print-button";
import { formatMoney, formatQuantity } from "@/domain/money";
import { database } from "@/server/database";
import { publicInvoice, type PublicInvoice } from "@/server/invoices";
import { publicRateLimit, publicTokenKey } from "@/server/public-rate-limit";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Invoice",
  robots: { index: false, follow: false },
};

function statusLabel(status: PublicInvoice["status"]): string {
  return status.replace(/_/g, " ");
}

export default async function SharedInvoicePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // A link that is being hammered stops answering rather than costing a query
  // each time.
  if (!publicRateLimit(publicTokenKey(token)).ok) notFound();
  let invoice: PublicInvoice;
  try {
    invoice = await publicInvoice(database(), token);
  } catch {
    notFound();
  }

  const pdfHref = `/api/public/invoices/${token}/pdf`;
  const paid = BigInt(invoice.paidMinor);
  const balance = BigInt(invoice.balanceMinor);

  return (
    <main className="mx-auto max-w-[860px] px-4 py-8 print:py-0">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 print:hidden">
        <p className="text-[12px] text-muted">Shared invoice. This link can be revoked by the business.</p>
        <div className="flex items-center gap-2">
          <a
            href={pdfHref}
            className="inline-flex items-center gap-1.5 rounded-[9px] bg-[var(--accent)] px-3 py-2 text-[12.5px] font-semibold text-[var(--accent-ink)]"
          >
            Download PDF
          </a>
          <a
            href={`${pdfHref}?paper=receipt`}
            className="inline-flex items-center gap-1.5 rounded-[9px] border border-line bg-[var(--surface)] px-3 py-2 text-[12.5px] font-medium text-ink"
          >
            Receipt PDF
          </a>
          <PrintButton />
        </div>
      </div>

      <article className="rounded-[16px] border border-line bg-[var(--surface)] p-6 print:border-0 print:p-0">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-5">
          <div>
            <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-ink">{invoice.business.name}</h1>
            {invoice.business.address ? <p className="mt-1 max-w-[320px] text-[12px] text-muted">{invoice.business.address}</p> : null}
            {invoice.business.taxNumber ? <p className="text-[12px] text-muted">Tax no. {invoice.business.taxNumber}</p> : null}
          </div>
          <div className="text-end">
            <p className="text-[15px] font-semibold uppercase tracking-[0.08em] text-ink">Tax invoice</p>
            <p className="mt-1 text-[13px] font-medium text-ink">{invoice.number ?? "Draft"}</p>
            <p className="text-[12px] text-muted">Issued {invoice.issueDate}</p>
            {invoice.dueDate ? <p className="text-[12px] text-muted">Due {invoice.dueDate}</p> : null}
            <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--accent-soft-ink)]">
              {statusLabel(invoice.status)}
            </p>
          </div>
        </header>

        <section className="grid gap-4 border-b border-line py-5 sm:grid-cols-2">
          <div>
            <h2 className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">Billed to</h2>
            <p className="mt-1 text-[13px] font-medium text-ink">{invoice.customerName || "Walk-in customer"}</p>
            {invoice.customerAddress ? <p className="text-[12px] text-muted">{invoice.customerAddress}</p> : null}
            {invoice.customerTaxNumber ? <p className="text-[12px] text-muted">Tax no. {invoice.customerTaxNumber}</p> : null}
          </div>
        </section>

        <table className="mt-5 w-full text-[12.5px]">
          <thead>
            <tr className="text-start text-[10px] uppercase tracking-[0.06em] text-muted">
              <th className="pb-2 text-start font-semibold">Description</th>
              <th className="pb-2 text-end font-semibold">Qty</th>
              <th className="pb-2 text-end font-semibold">Price</th>
              <th className="pb-2 text-end font-semibold">Tax</th>
              <th className="pb-2 text-end font-semibold">Amount</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line) => (
              <tr key={line.id} className="border-t border-line">
                <td className="py-2 pe-3 text-ink">
                  {line.description || line.productName}
                  {line.sku ? <span className="block text-[10.5px] text-muted">{line.sku}</span> : null}
                </td>
                <td className="tnum py-2 text-end text-ink">{formatQuantity(line.quantity)}</td>
                <td className="tnum py-2 text-end text-ink">{formatMoney(BigInt(line.unitPriceMinor), invoice.currency)}</td>
                <td className="tnum py-2 text-end text-muted">{(line.taxRateBp / 100).toFixed(line.taxRateBp % 100 === 0 ? 0 : 2)}%</td>
                <td className="tnum py-2 text-end text-ink">{formatMoney(BigInt(line.totalMinor), invoice.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <dl className="mt-5 ms-auto max-w-[300px] space-y-1.5 text-[12.5px]">
          <div className="flex justify-between gap-6">
            <dt className="text-muted">Subtotal</dt>
            <dd className="tnum text-ink">{invoice.totalsLabel.subtotal}</dd>
          </div>
          {BigInt(invoice.discountMinor) > 0n ? (
            <div className="flex justify-between gap-6">
              <dt className="text-muted">Discount</dt>
              <dd className="tnum text-ink">−{invoice.totalsLabel.discount}</dd>
            </div>
          ) : null}
          {invoice.taxes
            .filter((tax) => BigInt(tax.taxMinor) > 0n)
            .map((tax) => (
              <div key={`${tax.rateBp}-${tax.name}`} className="flex justify-between gap-6">
                <dt className="text-muted">
                  {tax.name || "Tax"} {(tax.rateBp / 100).toFixed(tax.rateBp % 100 === 0 ? 0 : 2)}%
                </dt>
                <dd className="tnum text-ink">{formatMoney(BigInt(tax.taxMinor), invoice.currency)}</dd>
              </div>
            ))}
          <div className="flex justify-between gap-6 border-t border-line pt-2 text-[14px] font-semibold">
            <dt className="text-ink">Total</dt>
            <dd className="tnum text-ink">{invoice.totalsLabel.total}</dd>
          </div>
          {paid > 0n ? (
            <div className="flex justify-between gap-6">
              <dt className="text-muted">Paid</dt>
              <dd className="tnum text-ink">−{invoice.totalsLabel.paid}</dd>
            </div>
          ) : null}
          <div className="flex justify-between gap-6 text-[14px] font-semibold">
            <dt className="text-ink">Balance due</dt>
            <dd className="tnum text-ink">{invoice.totalsLabel.balance}</dd>
          </div>
        </dl>

        {invoice.notes ? <p className="mt-6 whitespace-pre-line border-t border-line pt-4 text-[12px] text-muted">{invoice.notes}</p> : null}
        {invoice.business.terms ? <p className="mt-2 whitespace-pre-line text-[11.5px] text-muted">{invoice.business.terms}</p> : null}
        {invoice.business.footer ? <p className="mt-2 whitespace-pre-line text-[11.5px] text-muted">{invoice.business.footer}</p> : null}
      </article>
    </main>
  );
}
