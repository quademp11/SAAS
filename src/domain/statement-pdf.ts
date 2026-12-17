/**
 * A customer statement as an A4 PDF: header, ageing summary, and the movement
 * rows with a running balance. It draws what the caller passes; the totals come
 * from the ledger, never from arithmetic here.
 */

import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { readFileSync } from "node:fs";
import path from "node:path";
import { formatMoney } from "./money";

export type StatementPdfEntry = {
  date: string;
  description: string;
  reference: string;
  debitMinor: string;
  creditMinor: string;
  balanceMinor: string;
};

export type StatementPdfInput = {
  businessName: string;
  businessAddress: string;
  businessTaxNumber: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  currency: string;
  generatedAt: string;
  balanceMinor: string;
  creditLimitMinor: number;
  ageing: { label: string; minor: string }[];
  entries: StatementPdfEntry[];
  brandName: string;
};

const MARGIN = 40;
const PAGE_HEIGHT = 842;
const PAGE_WIDTH = 595;

function clean(text: string): string {
  // The standard fonts are WinAnsi; anything outside it would throw.
  return text.replace(/[^\x20-\x7E\u00A0-\u00FF]/g, "?");
}

function money(currency: string, value: string | number | bigint): string {
  return `${currency} ${formatMoney(BigInt(value), currency)}`;
}

export async function renderStatementPdf(input: StatementPdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const fontBytes = (name: string) => readFileSync(path.join(process.cwd(), "src", "lib", "fonts", name));
  const latinRegular = await doc.embedFont(fontBytes("NotoSans-Regular.ttf"));
  const latinBold = await doc.embedFont(fontBytes("NotoSans-Bold.ttf"));
  const arabicRegular = await doc.embedFont(fontBytes("NotoSansArabic-Regular.ttf"));
  const arabicBold = await doc.embedFont(fontBytes("NotoSansArabic-Bold.ttf"));
  const hasArabic = /[\u0600-\u06FF]/.test(JSON.stringify(input));
  const regular = hasArabic ? arabicRegular : latinRegular;
  const bold = hasArabic ? arabicBold : latinBold;
  const ink = rgb(0.12, 0.14, 0.18);
  const muted = rgb(0.42, 0.46, 0.52);
  const line = rgb(0.87, 0.88, 0.91);
  const accent = rgb(0.15, 0.39, 0.92);

  const page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - MARGIN;

  page.drawText(clean(input.businessName), { x: MARGIN, y: y - 16, size: 16, font: bold, color: ink });
  y -= 20;
  if (input.businessAddress) {
    page.drawText(clean(input.businessAddress), { x: MARGIN, y, size: 8, font: regular, color: muted });
    y -= 11;
  }
  if (input.businessTaxNumber) {
    page.drawText(clean(`Tax number ${input.businessTaxNumber}`), { x: MARGIN, y, size: 8, font: regular, color: muted });
    y -= 11;
  }

  page.drawText("STATEMENT OF ACCOUNT", { x: PAGE_WIDTH - MARGIN - 130, y: PAGE_HEIGHT - MARGIN - 16, size: 10, font: bold, color: accent });
  page.drawText(clean(`Generated ${input.generatedAt.slice(0, 10)}`), {
    x: PAGE_WIDTH - MARGIN - 130,
    y: PAGE_HEIGHT - MARGIN - 30,
    size: 8,
    font: regular,
    color: muted,
  });

  y -= 18;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_WIDTH - MARGIN, y }, thickness: 0.7, color: line });
  y -= 22;

  page.drawText(clean(input.customerName), { x: MARGIN, y, size: 12, font: bold, color: ink });
  y -= 15;
  const contact = [input.customerPhone, input.customerEmail].filter(Boolean).join(" · ");
  if (contact) {
    page.drawText(clean(contact), { x: MARGIN, y, size: 8.5, font: regular, color: muted });
    y -= 14;
  }

  page.drawText("Outstanding", { x: MARGIN, y, size: 9, font: regular, color: muted });
  page.drawText(clean(money(input.currency, input.balanceMinor)), { x: MARGIN + 70, y: y - 1, size: 12, font: bold, color: ink });
  if (input.creditLimitMinor > 0) {
    page.drawText(clean(`Credit limit ${money(input.currency, input.creditLimitMinor)}`), {
      x: PAGE_WIDTH - MARGIN - 160,
      y,
      size: 8.5,
      font: regular,
      color: muted,
    });
  }
  y -= 24;

  // Ageing buckets across the width.
  const bucketWidth = (PAGE_WIDTH - MARGIN * 2) / input.ageing.length;
  input.ageing.forEach((bucket, index) => {
    const x = MARGIN + index * bucketWidth;
    page.drawText(clean(bucket.label), { x, y, size: 7.5, font: regular, color: muted });
    page.drawText(clean(money(input.currency, bucket.minor)), { x, y: y - 12, size: 8.5, font: bold, color: ink });
  });
  y -= 30;

  // Column headings.
  const columns = [MARGIN, MARGIN + 62, PAGE_WIDTH - MARGIN - 210, PAGE_WIDTH - MARGIN - 140, PAGE_WIDTH - MARGIN - 70];
  const headings = ["Date", "Description", "Debit", "Credit", "Balance"];
  headings.forEach((heading, index) => {
    const x = index >= 2 ? columns[index]! - regular.widthOfTextAtSize(heading, 8) : columns[index]!;
    page.drawText(heading, { x, y, size: 8, font: bold, color: muted });
  });
  y -= 6;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_WIDTH - MARGIN, y }, thickness: 0.5, color: line });
  y -= 13;

  const rows = [...input.entries].reverse();
  const number = (value: string) => money(input.currency, value).slice(input.currency.length + 1);

  for (const entry of rows) {
    if (y < MARGIN + 70) {
      page.drawText("Continued on the next page", { x: MARGIN, y: MARGIN + 30, size: 8, font: regular, color: muted });
      const next = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      y = PAGE_HEIGHT - MARGIN;
      void next;
    }
    const label = entry.reference ? `${entry.description} · ${entry.reference}` : entry.description;
    const text = clean(label.length > 70 ? `${label.slice(0, 69)}…` : label);
    page.drawText(entry.date, { x: columns[0]!, y, size: 8.5, font: regular, color: ink });
    page.drawText(text, { x: columns[1]!, y, size: 8.5, font: regular, color: ink });

    const debit = BigInt(entry.debitMinor) > 0n ? number(entry.debitMinor) : "";
    const credit = BigInt(entry.creditMinor) > 0n ? number(entry.creditMinor) : "";
    page.drawText(debit, { x: columns[2]! - regular.widthOfTextAtSize(debit, 8.5), y, size: 8.5, font: regular, color: ink });
    page.drawText(credit, { x: columns[3]! - regular.widthOfTextAtSize(credit, 8.5), y, size: 8.5, font: regular, color: ink });
    const balance = number(entry.balanceMinor);
    page.drawText(balance, { x: columns[4]! - regular.widthOfTextAtSize(balance, 8.5), y, size: 8.5, font: bold, color: ink });
    y -= 13;
  }

  if (rows.length === 0) {
    page.drawText("No entries yet.", { x: MARGIN, y, size: 9, font: regular, color: muted });
    y -= 13;
  }

  y -= 6;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_WIDTH - MARGIN, y }, thickness: 0.5, color: line });
  y -= 16;
  page.drawText("Closing balance", { x: PAGE_WIDTH - MARGIN - 210, y, size: 9, font: bold, color: ink });
  const closing = money(input.currency, input.balanceMinor);
  page.drawText(clean(closing), {
    x: PAGE_WIDTH - MARGIN - regular.widthOfTextAtSize(closing, 9),
    y,
    size: 9,
    font: bold,
    color: ink,
  });

  page.drawText(clean(`Made with ${input.brandName}`), { x: MARGIN, y: MARGIN + 10, size: 7, font: regular, color: muted });

  const pages = doc.getPages();
  pages.forEach((p, index) => {
    p.drawText(`${input.brandName}  |  Page ${index + 1} of ${pages.length}`, { x: MARGIN, y: 18, size: 8, font: regular, color: muted });
  });

  return doc.save();
}
