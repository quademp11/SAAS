/**
 * Invoice and credit-note PDFs: A4 for print, 80 mm receipt for a counter.
 *
 * The numbers come from the stored document (one calculation, in
 * src/domain/invoice.ts). This module only lays them out. The app brand
 * appears once, in small type at the foot, and it comes from the brand
 * registry — never from a literal in a template.
 *
 * A QR is drawn only for Saudi documents (ZATCA Phase 1), and only when the
 * seller's VAT number is set. See docs/saas-plan.md §7.7 for what the MVP does
 * and does not claim.
 */

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import QRCode from "qrcode";
import { saudiQrPayload } from "./invoice";

export type PdfLine = {
  description: string;
  sku?: string;
  quantity: string;
  unitPriceMinor: string;
  discountMinor?: string;
  taxRateBp: number;
  taxMinor: string;
  totalMinor: string;
};

export type PdfDocumentInput = {
  kind: "invoice" | "credit_note";
  paper: "a4" | "receipt";
  number: string;
  issueDate: string;
  dueDate?: string | null;
  status: string;
  currency: string;
  seller: { name: string; taxNumber: string; address: string };
  buyer: { name: string; taxNumber: string; address: string };
  lines: PdfLine[];
  taxes: { rateBp: number; name: string; netMinor: string; taxMinor: string }[];
  subtotalMinor: string;
  discountMinor: string;
  netMinor: string;
  taxMinor: string;
  totalMinor: string;
  paidMinor?: string;
  balanceMinor?: string;
  notes?: string;
  terms?: string;
  footer?: string;
  reason?: string;
  country: string;
  template?: { accent?: string; showLogo?: boolean; footer?: string };
  brandName: string;
  formatMinor: (value: string | bigint) => string;
};

const A4 = { width: 595.28, height: 841.89 };
const RECEIPT = { width: 226.77, height: 700 };
const MARGIN = 46;

/** pdf-lib's standard fonts cover Latin-1 only; say so instead of crashing. */
function safe(text: string): string {
  return text.replace(/[^\u0000-\u00FF]/g, "?");
}

function hexColor(value: string | undefined) {
  const fallback = rgb(0.09, 0.4, 0.33);
  if (!value) return fallback;
  const match = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  if (!match) return fallback;
  const int = Number.parseInt(match[1]!, 16);
  return rgb(((int >> 16) & 255) / 255, ((int >> 8) & 255) / 255, (int & 255) / 255);
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const words = safe(text).split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > width && current) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

function labeledDate(value: string): string {
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

async function qrPng(input: PdfDocumentInput): Promise<Uint8Array | null> {
  if (input.country !== "SA" || !input.seller.taxNumber) return null;
  const payload = saudiQrPayload({
    sellerName: input.seller.name,
    vatNumber: input.seller.taxNumber,
    timestamp: `${input.issueDate}T00:00:00Z`,
    totalWithVat: input.totalMinor,
    vatTotal: input.taxMinor,
  });
  return QRCode.toBuffer(payload, { type: "png", margin: 0, width: 220 });
}

/** The common document data as drawn blocks. */
async function drawA4(page: PDFPage, input: PdfDocumentInput, bold: PDFFont, regular: PDFFont) {
  const accent = hexColor(input.template?.accent);
  const ink = rgb(0.09, 0.1, 0.12);
  const muted = rgb(0.42, 0.45, 0.49);
  const line = rgb(0.85, 0.86, 0.88);
  const { width, height } = A4;
  let y = height - MARGIN;

  // Seller
  if (input.template?.showLogo !== false) {
    page.drawRectangle({ x: MARGIN, y: y - 30, width: 30, height: 30, color: accent, opacity: 0.12 });
    page.drawText(safe(input.seller.name).slice(0, 1).toUpperCase(), {
      x: MARGIN + 10,
      y: y - 21,
      size: 14,
      font: bold,
      color: accent,
    });
  }
  page.drawText(safe(input.seller.name).slice(0, 48), { x: MARGIN + 38, y: y - 12, size: 13, font: bold, color: ink });
  page.drawText(safe(input.seller.address || "").slice(0, 70), { x: MARGIN + 38, y: y - 26, size: 8, font: regular, color: muted });
  if (input.seller.taxNumber) {
    page.drawText(`Tax no. ${safe(input.seller.taxNumber)}`, { x: MARGIN + 38, y: y - 38, size: 8, font: regular, color: muted });
  }

  // Title block, right side
  const title = input.kind === "invoice" ? "TAX INVOICE" : "CREDIT NOTE";
  const titleWidth = bold.widthOfTextAtSize(title, 16);
  page.drawText(title, { x: width - MARGIN - titleWidth, y: y - 12, size: 16, font: bold, color: ink });
  const numberText = safe(input.number);
  page.drawText(numberText, {
    x: width - MARGIN - regular.widthOfTextAtSize(numberText, 9),
    y: y - 28,
    size: 9,
    font: regular,
    color: muted,
  });
  const statusText = input.status.toUpperCase();
  page.drawText(statusText, {
    x: width - MARGIN - bold.widthOfTextAtSize(statusText, 8),
    y: y - 40,
    size: 8,
    font: bold,
    color: accent,
  });

  y -= 66;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: width - MARGIN, y }, thickness: 0.8, color: line });
  y -= 20;

  // Buyer and dates
  page.drawText("BILL TO", { x: MARGIN, y, size: 7, font: bold, color: muted });
  let leftY = y - 13;
  page.drawText(safe(input.buyer.name || "Walk-in customer").slice(0, 60), { x: MARGIN, y: leftY, size: 10, font: bold, color: ink });
  leftY -= 12;
  for (const row of wrap(input.buyer.address, regular, 8, 240)) {
    page.drawText(row, { x: MARGIN, y: leftY, size: 8, font: regular, color: muted });
    leftY -= 10;
  }
  if (input.buyer.taxNumber) {
    page.drawText(`Tax no. ${safe(input.buyer.taxNumber)}`, { x: MARGIN, y: leftY, size: 8, font: regular, color: muted });
  }

  const rightX = width - MARGIN;
  const dateRows: [string, string][] = [
    ["Issued", labeledDate(input.issueDate)],
    ...(input.dueDate ? ([["Due", labeledDate(input.dueDate)]] as [string, string][]) : []),
  ];
  let rightY = y - 13;
  for (const [label, value] of dateRows) {
    page.drawText(label, { x: rightX - 130, y: rightY, size: 8, font: regular, color: muted });
    page.drawText(value, { x: rightX - regular.widthOfTextAtSize(value, 8), y: rightY, size: 8, font: regular, color: ink });
    rightY -= 12;
  }
  if (input.reason) {
    page.drawText("Reason", { x: rightX - 130, y: rightY, size: 8, font: regular, color: muted });
    const reasonLines = wrap(input.reason, regular, 8, 110);
    page.drawText(reasonLines[0]!, { x: rightX - regular.widthOfTextAtSize(reasonLines[0]!, 8), y: rightY, size: 8, font: regular, color: ink });
    rightY -= 12;
  }

  y = Math.min(leftY, rightY) - 18;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: width - MARGIN, y }, thickness: 0.8, color: line });
  y -= 16;

  // Table header
  const columns = { description: MARGIN, qty: MARGIN + 268, price: MARGIN + 330, tax: MARGIN + 400, amount: width - MARGIN };
  page.drawText("DESCRIPTION", { x: columns.description, y, size: 7, font: bold, color: muted });
  page.drawText("QTY", { x: columns.qty, y, size: 7, font: bold, color: muted });
  page.drawText("PRICE", { x: columns.price, y, size: 7, font: bold, color: muted });
  page.drawText("TAX", { x: columns.tax, y, size: 7, font: bold, color: muted });
  const amountHeader = "AMOUNT";
  page.drawText(amountHeader, { x: columns.amount - bold.widthOfTextAtSize(amountHeader, 7), y, size: 7, font: bold, color: muted });
  y -= 6;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: width - MARGIN, y }, thickness: 0.5, color: line });
  y -= 14;

  const maxY = MARGIN + 170;
  for (const item of input.lines) {
    const descriptionLines = wrap(item.description || item.sku || "Item", regular, 9, 250);
    if (y < maxY) break; // A one-page invoice; a very long one is a later feature.
    page.drawText(descriptionLines[0]!, { x: columns.description, y, size: 9, font: regular, color: ink });
    if (item.sku) page.drawText(safe(item.sku).slice(0, 30), { x: columns.description, y: y - 10, size: 7, font: regular, color: muted });
    page.drawText(safe(item.quantity), { x: columns.qty, y, size: 9, font: regular, color: ink });
    page.drawText(input.formatMinor(item.unitPriceMinor), { x: columns.price, y, size: 9, font: regular, color: ink });
    page.drawText(`${(item.taxRateBp / 100).toFixed(item.taxRateBp % 100 === 0 ? 0 : 2)}%`, { x: columns.tax, y, size: 9, font: regular, color: muted });
    const amount = input.formatMinor(item.totalMinor);
    page.drawText(amount, { x: columns.amount - regular.widthOfTextAtSize(amount, 9), y, size: 9, font: regular, color: ink });
    y -= 12 + (descriptionLines.length - 1) * 10 + (item.sku ? 8 : 0) + 8;
  }

  y -= 4;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: width - MARGIN, y }, thickness: 0.5, color: line });
  y -= 16;

  // Totals
  const totalRows: [string, string, boolean][] = [
    ["Subtotal", input.formatMinor(input.subtotalMinor), false],
    ...(BigInt(input.discountMinor) > 0n ? ([["Discount", `-${input.formatMinor(input.discountMinor)}`, false]] as [string, string, boolean][]) : []),
    ...input.taxes
      .filter((entry) => BigInt(entry.taxMinor) > 0n)
      .map((entry): [string, string, boolean] => [
        `${entry.name || "Tax"} ${(entry.rateBp / 100).toFixed(entry.rateBp % 100 === 0 ? 0 : 2)}%`,
        input.formatMinor(entry.taxMinor),
        false,
      ]),
    ["Total", input.formatMinor(input.totalMinor), true],
    ...(input.paidMinor && BigInt(input.paidMinor) > 0n ? ([["Paid", `-${input.formatMinor(input.paidMinor)}`, false]] as [string, string, boolean][]) : []),
    ...(input.balanceMinor !== undefined ? ([["Balance due", input.formatMinor(input.balanceMinor), true]] as [string, string, boolean][]) : []),
  ];
  for (const [label, value, strong] of totalRows) {
    const font = strong ? bold : regular;
    const size = strong ? 11 : 9;
    if (strong) {
      page.drawLine({
        start: { x: width - MARGIN - 190, y: y + 8 },
        end: { x: width - MARGIN, y: y + 8 },
        thickness: 0.5,
        color: line,
      });
    }
    page.drawText(label, { x: width - MARGIN - 190, y, size, font, color: strong ? ink : muted });
    page.drawText(value, {
      x: width - MARGIN - font.widthOfTextAtSize(value, size),
      y,
      size,
      font,
      color: ink,
    });
    y -= strong ? 18 : 14;
  }

  // QR (Saudi only) under the buyer block
  const png = await qrPng(input);
  if (png) {
    const image = await page.doc.embedPng(png);
    page.drawImage(image, { x: MARGIN, y: Math.max(MARGIN + 96, y - 4), width: 84, height: 84 });
  }

  // Notes and footer
  let footY = MARGIN + 84;
  if (input.notes) {
    for (const row of wrap(input.notes, regular, 8, width - MARGIN * 2).slice(0, 3)) {
      page.drawText(row, { x: MARGIN, y: footY, size: 8, font: regular, color: muted });
      footY -= 10;
    }
  }
  if (input.terms) {
    footY -= 4;
    for (const row of wrap(input.terms, regular, 8, width - MARGIN * 2).slice(0, 3)) {
      page.drawText(row, { x: MARGIN, y: footY, size: 8, font: regular, color: muted });
      footY -= 10;
    }
  }
  const footer = input.template?.footer || input.footer;
  if (footer) {
    footY -= 4;
    for (const row of wrap(footer, regular, 8, width - MARGIN * 2).slice(0, 2)) {
      page.drawText(row, { x: MARGIN, y: footY, size: 8, font: regular, color: muted });
      footY -= 10;
    }
  }

  page.drawLine({ start: { x: MARGIN, y: MARGIN + 26 }, end: { x: width - MARGIN, y: MARGIN + 26 }, thickness: 0.5, color: line });
  const brandLine = `Made with ${input.brandName}`;
  page.drawText(safe(brandLine), { x: MARGIN, y: MARGIN + 14, size: 7, font: regular, color: muted });
  const pageText = `${safe(input.number)} · page 1`;
  page.drawText(pageText, {
    x: width - MARGIN - regular.widthOfTextAtSize(pageText, 7),
    y: MARGIN + 14,
    size: 7,
    font: regular,
    color: muted,
  });
}

async function drawReceipt(page: PDFPage, input: PdfDocumentInput, bold: PDFFont, regular: PDFFont) {
  const accent = hexColor(input.template?.accent);
  const ink = rgb(0.09, 0.1, 0.12);
  const muted = rgb(0.42, 0.45, 0.49);
  const width = RECEIPT.width;
  const centre = width / 2;
  let y = RECEIPT.height - 30;

  const title = input.kind === "invoice" ? "TAX INVOICE" : "CREDIT NOTE";
  page.drawText(safe(input.seller.name).slice(0, 30), { x: (width - bold.widthOfTextAtSize(safe(input.seller.name).slice(0, 30), 12)) / 2, y, size: 12, font: bold, color: ink });
  y -= 16;
  page.drawText(title, { x: (width - bold.widthOfTextAtSize(title, 9)) / 2, y, size: 9, font: bold, color: accent });
  y -= 14;
  page.drawText(safe(input.number), { x: (width - regular.widthOfTextAtSize(safe(input.number), 9)) / 2, y, size: 9, font: regular, color: ink });
  y -= 12;
  const issued = labeledDate(input.issueDate);
  page.drawText(issued, { x: (width - regular.widthOfTextAtSize(issued, 8)) / 2, y, size: 8, font: regular, color: muted });
  y -= 14;
  page.drawLine({ start: { x: 16, y }, end: { x: width - 16, y }, thickness: 0.5, color: muted });
  y -= 14;

  for (const item of input.lines) {
    const name = safe(item.description || item.sku || "Item").slice(0, 40);
    page.drawText(name, { x: 16, y, size: 8, font: regular, color: ink });
    y -= 10;
    page.drawText(`${safe(item.quantity)} × ${input.formatMinor(item.unitPriceMinor)}`, { x: 16, y, size: 7, font: regular, color: muted });
    const amount = input.formatMinor(item.totalMinor);
    page.drawText(amount, { x: width - 16 - regular.widthOfTextAtSize(amount, 8), y: y + 10, size: 8, font: regular, color: ink });
    y -= 12;
  }

  y -= 4;
  page.drawLine({ start: { x: 16, y }, end: { x: width - 16, y }, thickness: 0.5, color: muted });
  y -= 14;
  const rows: [string, string, boolean][] = [
    ["Subtotal", input.formatMinor(input.subtotalMinor), false],
    ...input.taxes
      .filter((entry) => BigInt(entry.taxMinor) > 0n)
      .map((entry): [string, string, boolean] => [`${entry.name || "Tax"} ${(entry.rateBp / 100).toFixed(0)}%`, input.formatMinor(entry.taxMinor), false]),
    ["Total", input.formatMinor(input.totalMinor), true],
    ...(input.balanceMinor !== undefined ? ([["Balance", input.formatMinor(input.balanceMinor), false]] as [string, string, boolean][]) : []),
  ];
  for (const [label, value, strong] of rows) {
    const font = strong ? bold : regular;
    page.drawText(label, { x: 16, y, size: strong ? 10 : 8, font, color: strong ? ink : muted });
    page.drawText(value, { x: width - 16 - font.widthOfTextAtSize(value, strong ? 10 : 8), y, size: strong ? 10 : 8, font, color: ink });
    y -= strong ? 16 : 12;
  }

  const png = await qrPng(input);
  if (png) {
    const image = await page.doc.embedPng(png);
    page.drawImage(image, { x: centre - 32, y: Math.max(54, y - 70), width: 64, height: 64 });
    y -= 76;
  }

  if (input.notes) {
    for (const row of wrap(input.notes, regular, 7, width - 32).slice(0, 3)) {
      page.drawText(row, { x: 16, y, size: 7, font: regular, color: muted });
      y -= 9;
    }
  }
  const footer = input.template?.footer || input.footer;
  if (footer) {
    for (const row of wrap(footer, regular, 7, width - 32).slice(0, 2)) {
      page.drawText(row, { x: 16, y, size: 7, font: regular, color: muted });
      y -= 9;
    }
  }

  const brandLine = `Made with ${input.brandName}`;
  page.drawText(safe(brandLine), { x: (width - regular.widthOfTextAtSize(safe(brandLine), 7)) / 2, y: 26, size: 7, font: regular, color: muted });
}

export async function renderDocumentPdf(input: PdfDocumentInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${input.kind === "invoice" ? "Invoice" : "Credit note"} ${input.number}`);
  doc.setProducer(input.brandName);
  doc.setCreator(input.brandName);

  const page = doc.addPage(input.paper === "receipt" ? [RECEIPT.width, RECEIPT.height] : [A4.width, A4.height]);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);

  if (input.paper === "receipt") await drawReceipt(page, input, bold, regular);
  else await drawA4(page, input, bold, regular);

  return doc.save();
}
