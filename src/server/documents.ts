/**
 * Assemble the PDF input from a stored document. The PDF generator draws what
 * this returns; it never reads the database and never recalculates a total.
 */

import { formatMoney, exponentFor } from "@/domain/money";
import { renderDocumentPdf, type PdfDocumentInput, type PdfLine } from "@/domain/pdf";
import { brand } from "@/lib/brand";
import { getCreditNote } from "./credit-notes";
import { withTenant, type Db } from "./db";
import type { PermissionContext } from "./rbac";
import { businessSettings, getInvoice, publicInvoice } from "./invoices";

function formatter(currency: string) {
  exponentFor(currency);
  return (value: string | bigint) => formatMoney(BigInt(value), currency);
}

function linesFrom(document: {
  lines: {
    description: string;
    productName?: string;
    sku?: string;
    quantity: string;
    unitPriceMinor: string;
    discountMinor?: string;
    taxRateBp: number;
    taxMinor: string;
    totalMinor: string;
  }[];
}): PdfLine[] {
  return document.lines.map((line) => ({
    description: line.description || line.productName || "",
    sku: line.sku ?? "",
    quantity: line.quantity,
    unitPriceMinor: line.unitPriceMinor,
    discountMinor: line.discountMinor ?? "0",
    taxRateBp: line.taxRateBp,
    taxMinor: line.taxMinor,
    totalMinor: line.totalMinor,
  }));
}

export async function invoicePdf(
  db: Db,
  context: PermissionContext,
  invoiceId: string,
  paper: "a4" | "receipt",
): Promise<Uint8Array> {
  const invoice = await getInvoice(db, context, invoiceId);
  const business = await withTenant(db, context, (tx) => businessSettings(tx, context.businessId));

  const input: PdfDocumentInput = {
    kind: "invoice",
    paper,
    number: invoice.number ?? "DRAFT",
    issueDate: invoice.issueDate,
    dueDate: invoice.dueDate,
    status: invoice.status,
    currency: invoice.currency,
    seller: { name: business.name, taxNumber: business.taxNumber, address: business.address },
    buyer: { name: invoice.customerName, taxNumber: invoice.customerTaxNumber, address: invoice.customerAddress },
    lines: linesFrom(invoice),
    taxes: invoice.taxes,
    subtotalMinor: invoice.subtotalMinor,
    discountMinor: invoice.discountMinor,
    netMinor: invoice.netMinor,
    taxMinor: invoice.taxMinor,
    totalMinor: invoice.totalMinor,
    paidMinor: invoice.paidMinor,
    balanceMinor: invoice.balanceMinor,
    notes: invoice.notes,
    terms: business.invoiceTerms,
    footer: business.invoiceFooter,
    country: business.country,
    template: business.invoiceTemplate as PdfDocumentInput["template"],
    brandName: brand.name,
    formatMinor: formatter(invoice.currency),
  };
  return renderDocumentPdf(input);
}

export async function creditNotePdf(
  db: Db,
  context: PermissionContext,
  creditNoteId: string,
  paper: "a4" | "receipt",
): Promise<Uint8Array> {
  const note = await getCreditNote(db, context, creditNoteId);
  const invoice = await getInvoice(db, context, note.invoiceId);
  const business = await withTenant(db, context, (tx) => businessSettings(tx, context.businessId));

  const input: PdfDocumentInput = {
    kind: "credit_note",
    paper,
    number: note.number,
    issueDate: note.issueDate,
    status: note.voidsInvoice ? "voids invoice" : "finalized",
    currency: note.currency,
    seller: { name: business.name, taxNumber: business.taxNumber, address: business.address },
    buyer: { name: invoice.customerName, taxNumber: invoice.customerTaxNumber, address: invoice.customerAddress },
    lines: linesFrom(note),
    taxes: [],
    subtotalMinor: note.subtotalMinor,
    discountMinor: note.discountMinor,
    netMinor: note.netMinor,
    taxMinor: note.taxMinor,
    totalMinor: note.totalMinor,
    balanceMinor: note.totalMinor,
    notes: `For invoice ${note.invoiceNumber ?? ""}. ${note.reason}`.trim(),
    terms: business.invoiceTerms,
    footer: business.invoiceFooter,
    country: business.country,
    template: business.invoiceTemplate as PdfDocumentInput["template"],
    brandName: brand.name,
    formatMinor: formatter(note.currency),
  };
  return renderDocumentPdf(input);
}

export async function publicInvoicePdf(db: Db, token: string, paper: "a4" | "receipt"): Promise<Uint8Array> {
  const shared = await publicInvoice(db, token);
  const input: PdfDocumentInput = {
    kind: "invoice",
    paper,
    number: shared.number ?? "DRAFT",
    issueDate: shared.issueDate,
    dueDate: shared.dueDate,
    status: shared.status,
    currency: shared.currency,
    seller: {
      name: shared.business.name,
      taxNumber: shared.business.taxNumber,
      address: shared.business.address,
    },
    buyer: { name: shared.customerName, taxNumber: shared.customerTaxNumber, address: shared.customerAddress },
    lines: linesFrom(shared),
    taxes: shared.taxes,
    subtotalMinor: shared.subtotalMinor,
    discountMinor: shared.discountMinor,
    netMinor: shared.netMinor,
    taxMinor: shared.taxMinor,
    totalMinor: shared.totalMinor,
    paidMinor: shared.paidMinor,
    balanceMinor: shared.balanceMinor,
    notes: shared.notes,
    terms: shared.business.terms,
    footer: shared.business.footer,
    country: shared.business.country,
    template: shared.business.template as PdfDocumentInput["template"],
    brandName: brand.name,
    formatMinor: formatter(shared.currency),
  };
  return renderDocumentPdf(input);
}
