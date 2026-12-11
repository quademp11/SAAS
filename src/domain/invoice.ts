/**
 * Invoice arithmetic, numbering, derived status and the Saudi QR payload.
 *
 * One rule: a document's totals are the sum of its stored lines. There is no
 * second calculation in the UI, in the PDF or in the ledger. Money is integer
 * minor units (see ./money.ts); nothing here uses `number` for an amount.
 *
 * Discounts, in this order:
 *   1. The entered price is turned into a tax-exclusive net (inclusive prices
 *      first have their tax taken out).
 *   2. A line discount (percent or amount) comes off that net.
 *   3. The document discount is allocated across the remaining net by largest
 *      remainder, so the parts always add up to it exactly.
 *   4. Tax is recomputed on the final net. So
 *      subtotal − discounts = net, and net + tax = total, to the minor unit.
 */

import {
  allocateDiscount,
  discountAmount,
  exponentFor,
  lineBase,
  roundHalfUp,
  taxExclusive,
  taxInclusive,
} from "./money";

export type InvoiceLineInput = {
  quantity: string;
  unitPriceMinor: bigint;
  /** Line discount as basis points (0–10000). */
  discountBp?: number;
  /** Line discount as an explicit amount. Refused together with `discountBp`. */
  discountMinor?: bigint;
  taxRateBp: number;
  taxName?: string;
  /** True when the entered unit price already contains the tax. */
  taxInclusive?: boolean;
  productId?: string | null;
  productName?: string;
  sku?: string;
  unit?: string;
  /** Free text that replaces the product name on the document. */
  description?: string;
};

export type DocumentDiscount = { bp: number } | { minor: bigint } | null;

export type InvoiceLineTotals = {
  productId: string | null;
  productName: string;
  sku: string;
  unit: string;
  quantity: string;
  unitPriceMinor: bigint;
  taxRateBp: number;
  taxName: string;
  taxInclusive: boolean;
  /** Tax-exclusive value of the entered quantity and price, before discounts. */
  baseMinor: bigint;
  /** Line discount plus this line's share of the document discount. */
  discountMinor: bigint;
  netMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
};

export type InvoiceTotals = {
  lines: InvoiceLineTotals[];
  subtotalMinor: bigint;
  discountMinor: bigint;
  netMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
  /** Tax per rate, for the invoice footer: one row per rate name + rate. */
  taxes: { rateBp: number; name: string; netMinor: bigint; taxMinor: bigint }[];
};

export class InvoiceMathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvoiceMathError";
  }
}

function assertRate(rateBp: number): void {
  if (!Number.isInteger(rateBp) || rateBp < 0 || rateBp > 10000) {
    throw new InvoiceMathError(`Tax rate must be whole basis points between 0 and 10000, got ${rateBp}`);
  }
}

export function invoiceTotals(
  currency: string,
  lines: readonly InvoiceLineInput[],
  documentDiscount: DocumentDiscount = null,
): InvoiceTotals {
  // Currency check up front: an unknown currency is a bug, not a document.
  exponentFor(currency);
  if (lines.length === 0) throw new InvoiceMathError("An invoice needs at least one line");

  const narrowed = lines.map((line) => {
    assertRate(line.taxRateBp);
    if (line.unitPriceMinor < 0n) throw new InvoiceMathError("A unit price cannot be negative");
    const gross = lineBase(line.quantity, line.unitPriceMinor);
    const inclusive = line.taxInclusive ?? false;
    const taxOnEnteredPrice = inclusive ? taxInclusive(gross, line.taxRateBp) : 0n;
    const net = inclusive ? gross - taxOnEnteredPrice : gross;

    if (line.discountBp !== undefined && line.discountMinor !== undefined) {
      throw new InvoiceMathError("A line takes a percent discount or an amount, not both");
    }
    const discount =
      line.discountMinor !== undefined ? line.discountMinor : discountAmount(net, line.discountBp ?? 0);
    if (discount < 0n) throw new InvoiceMathError("A line discount cannot be negative");
    if (discount > net) throw new InvoiceMathError("A line discount cannot exceed the line value");

    return { line, net, discount, netAfterLine: net - discount };
  });

  const totalNetAfterLines = narrowed.reduce((sum, row) => sum + row.netAfterLine, 0n);
  const document = (() => {
    if (documentDiscount === null) return 0n;
    if ("bp" in documentDiscount) {
      if (!Number.isInteger(documentDiscount.bp) || documentDiscount.bp < 0 || documentDiscount.bp > 10000) {
        throw new InvoiceMathError("The invoice discount must be between 0% and 100%");
      }
      return roundHalfUp(totalNetAfterLines * BigInt(documentDiscount.bp), 10000n);
    }
    const amount = documentDiscount.minor;
    if (amount < 0n) throw new InvoiceMathError("The invoice discount cannot be negative");
    if (amount > totalNetAfterLines) throw new InvoiceMathError("The invoice discount cannot exceed the invoice value");
    return amount;
  })();

  const shares = allocateDiscount(
    document,
    narrowed.map((row) => row.netAfterLine),
  );

  const totals: InvoiceLineTotals[] = narrowed.map((row, index) => {
    const net = row.netAfterLine - (shares[index] ?? 0n);
    const tax = taxExclusive(net, row.line.taxRateBp);
    return {
      productId: row.line.productId ?? null,
      productName: row.line.productName ?? row.line.description ?? "",
      sku: row.line.sku ?? "",
      unit: row.line.unit ?? "",
      quantity: row.line.quantity,
      unitPriceMinor: row.line.unitPriceMinor,
      taxRateBp: row.line.taxRateBp,
      taxName: row.line.taxName ?? "",
      taxInclusive: row.line.taxInclusive ?? false,
      baseMinor: row.net,
      discountMinor: row.discount + (shares[index] ?? 0n),
      netMinor: net,
      taxMinor: tax,
      totalMinor: net + tax,
    };
  });

  const sum = (pick: (line: InvoiceLineTotals) => bigint) => totals.reduce((total, line) => total + pick(line), 0n);

  const byRate = new Map<string, { rateBp: number; name: string; netMinor: bigint; taxMinor: bigint }>();
  for (const line of totals) {
    const key = `${line.taxRateBp}:${line.taxName}`;
    const bucket = byRate.get(key) ?? { rateBp: line.taxRateBp, name: line.taxName, netMinor: 0n, taxMinor: 0n };
    bucket.netMinor += line.netMinor;
    bucket.taxMinor += line.taxMinor;
    byRate.set(key, bucket);
  }

  const netMinor = sum((line) => line.netMinor);
  const taxMinor = sum((line) => line.taxMinor);
  const totalMinor = sum((line) => line.totalMinor);

  // The one invariant that must never drift.
  if (netMinor + taxMinor !== totalMinor) {
    throw new InvoiceMathError(`Invoice totals do not reconcile: ${netMinor} + ${taxMinor} != ${totalMinor}`);
  }

  return {
    lines: totals,
    subtotalMinor: sum((line) => line.baseMinor),
    discountMinor: sum((line) => line.discountMinor),
    netMinor,
    taxMinor,
    totalMinor,
    taxes: [...byRate.values()].sort((a, b) => b.rateBp - a.rateBp),
  };
}

/* ------------------------------------------------------------------ status */

export type InvoiceFacts = {
  finalizedAt: string | null;
  issueDate: string;
  dueDate: string | null;
  totalMinor: bigint;
  paidMinor: bigint;
  creditedMinor: bigint;
  /** A credit note marked as voiding the invoice. */
  voided: boolean;
};

export type InvoiceStatus =
  | "draft"
  | "finalized"
  | "partly_paid"
  | "paid"
  | "overdue"
  | "credited"
  | "voided";

/**
 * Status is derived from facts, never stored. `today` is the business's local
 * date (YYYY-MM-DD), not the browser's.
 */
export function invoiceStatus(facts: InvoiceFacts, today: string): InvoiceStatus {
  if (facts.finalizedAt === null) return "draft";
  if (facts.voided) return "voided";

  const balance = facts.totalMinor - facts.paidMinor - facts.creditedMinor;
  if (balance <= 0n) {
    if (facts.paidMinor >= facts.totalMinor) return "paid";
    return facts.creditedMinor >= facts.totalMinor ? "credited" : "paid";
  }
  if (facts.creditedMinor >= facts.totalMinor) return "credited";
  if (facts.dueDate !== null && facts.dueDate < today) return "overdue";
  if (facts.paidMinor > 0n || facts.creditedMinor > 0n) return "partly_paid";
  return "finalized";
}

/** How much of an invoice a credit note may still take. */
export function creditableMinor(facts: { totalMinor: bigint; creditedMinor: bigint }): bigint {
  const left = facts.totalMinor - facts.creditedMinor;
  return left > 0n ? left : 0n;
}

/** The amount still due: never below zero. */
export function balanceMinor(facts: { totalMinor: bigint; paidMinor: bigint; creditedMinor: bigint }): bigint {
  const left = facts.totalMinor - facts.paidMinor - facts.creditedMinor;
  return left > 0n ? left : 0n;
}

/* ---------------------------------------------------------------- numbering */

/**
 * Fill `{YYYY}`, `{YY}`, `{MM}`, `{DD}`, `{SERIES}` and `{SEQ:n}`. An unknown
 * token is left as it is, so a typo shows on the document instead of silently
 * vanishing.
 */
export function formatDocumentNumber(
  format: string,
  date: string,
  sequence: bigint | number,
  series = "INV",
): string {
  const [year = "0000", month = "01", day = "01"] = date.split("-");
  return format
    .replace(/\{YYYY\}/g, year)
    .replace(/\{YY\}/g, year.slice(-2))
    .replace(/\{MM\}/g, month)
    .replace(/\{DD\}/g, day)
    .replace(/\{SERIES\}/g, series)
    .replace(/\{SEQ:(\d+)\}/g, (_match, width: string) => String(sequence).padStart(Number(width), "0"))
    .replace(/\{SEQ\}/g, String(sequence));
}

/* --------------------------------------------------------- Saudi QR payload */

/**
 * ZATCA Phase 1 QR: base64 of Tag-Length-Value fields, tags 1–5. It is a
 * placeholder for a real tax invoice; see docs/saas-plan.md §7.7.
 */
export function saudiQrPayload(input: {
  sellerName: string;
  vatNumber: string;
  timestamp: string;
  totalWithVat: string;
  vatTotal: string;
}): string {
  const fields = [input.sellerName, input.vatNumber, input.timestamp, input.totalWithVat, input.vatTotal];
  const bytes: number[] = [];
  fields.forEach((value, index) => {
    const encoded = new TextEncoder().encode(value);
    if (encoded.length > 255) throw new InvoiceMathError("A QR field is longer than 255 bytes");
    bytes.push(index + 1, encoded.length, ...encoded);
  });
  // base64 without Buffer: the domain runs in the browser for the preview too.
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index]!;
    const b = bytes[index + 1];
    const c = bytes[index + 2];
    out += alphabet[a >> 2];
    out += alphabet[((a & 3) << 4) | ((b ?? 0) >> 4)];
    out += b === undefined ? "=" : alphabet[((b & 15) << 2) | ((c ?? 0) >> 6)];
    out += c === undefined ? "=" : alphabet[c & 63];
  }
  return out;
}
