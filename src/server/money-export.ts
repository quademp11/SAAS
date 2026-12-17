/**
 * Files for the accountant: the expense list and an account statement, as a
 * workbook and as a PDF. Both read the same service functions as the screen, so
 * a file cannot disagree with what the owner sees.
 */

import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
import { formatMoney } from "@/domain/money";
import { accountStatement, type AccountStatement } from "./accounts";
import { withTenant, type Db } from "./db";
import { businessSettings } from "./invoices";
import { brand } from "@/lib/brand";
import { listExpenses, listExpenseCategories, type ExpenseDetail } from "./expenses";
import type { PermissionContext } from "./rbac";

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 48;

async function businessOf(db: Db, context: PermissionContext) {
  return withTenant(db, context, (tx) => businessSettings(tx, context.businessId));
}

function money(value: string, currency: string): number {
  return Number(formatMoney(BigInt(value), currency).replace(/,/g, ""));
}

export async function expenseListXlsx(db: Db, context: PermissionContext): Promise<Uint8Array> {
  const business = await businessOf(db, context);
  const { expenses, totals } = await listExpenses(db, context);
  const categories = await listExpenseCategories(db, context);

  const list: (string | number)[][] = [
    [`Expenses — ${business.name}`],
    ["Currency", business.currency],
    [],
    ["Date", "Category", "Payee", "Description", "Reference", "Paid from", "Net", "Tax", "Total", "Tax recoverable", "Status"],
    ...expenses.map((expense) => [
      expense.spentOn,
      expense.categoryName,
      expense.payee,
      expense.description,
      expense.reference,
      expense.accountName,
      money(expense.netMinor, business.currency),
      money(expense.taxMinor, business.currency),
      expense.reversesExpenseId === null ? money(expense.amountMinor, business.currency) : -money(expense.amountMinor, business.currency),
      expense.taxRecoverable ? "Yes" : "No",
      expense.status,
    ]),
    [],
    ["Total", "", "", "", "", "", money(totals.netMinor, business.currency), money(totals.taxMinor, business.currency), money(totals.amountMinor, business.currency)],
  ];

  const byCategory = new Map<string, { name: string; amount: bigint; net: bigint; tax: bigint }>();
  for (const expense of expenses) {
    if (expense.status === "rejected") continue;
    const bucket = byCategory.get(expense.categoryId) ?? {
      name: expense.categoryName,
      amount: 0n,
      net: 0n,
      tax: 0n,
    };
    const sign = expense.reversesExpenseId === null ? 1n : -1n;
    bucket.amount += sign * BigInt(expense.amountMinor);
    bucket.net += sign * BigInt(expense.netMinor);
    bucket.tax += sign * BigInt(expense.taxMinor);
    byCategory.set(expense.categoryId, bucket);
  }
  const summary: (string | number)[][] = [
    ["Category", "Expense account", "Net", "Tax", "Total"],
    ...[...byCategory.values()].map((bucket) => {
      const category = categories.find((entry) => entry.name === bucket.name);
      return [
        bucket.name,
        category ? `${category.accountCode} ${category.accountName}` : "",
        money(bucket.net.toString(), business.currency),
        money(bucket.tax.toString(), business.currency),
        money(bucket.amount.toString(), business.currency),
      ];
    }),
    [],
    ["Pending approval", totals.pendingCount],
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(list), "Expenses");
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(summary), "By category");
  const bytes = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new Uint8Array(bytes);
}

export async function accountStatementXlsx(
  db: Db,
  context: PermissionContext,
  accountId: string,
): Promise<Uint8Array> {
  const business = await businessOf(db, context);
  const statement = await accountStatement(db, context, accountId);
  const rows: (string | number)[][] = [
    [`${statement.account.code} ${statement.account.name} — ${business.name}`],
    ["Currency", business.currency],
    [],
    ["Date", "Entry", "Memo", "In", "Out", "Balance"],
    ...statement.lines.map((line) => [
      line.date,
      line.entryNo,
      line.memo,
      money(line.debitMinor, business.currency),
      money(line.creditMinor, business.currency),
      money(line.balanceMinor, business.currency),
    ]),
    [],
    ["Closing balance", "", "", "", "", money(statement.closingMinor, business.currency)],
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), "Statement");
  const bytes = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new Uint8Array(bytes);
}

export async function expenseListPdf(db: Db, context: PermissionContext): Promise<Uint8Array> {
  const business = await businessOf(db, context);
  const { expenses, totals } = await listExpenses(db, context);
  return renderTablePdf({
    title: `Expenses — ${business.name}`,
    subtitle: [`Currency ${business.currency}`, `Total ${formatMoney(BigInt(totals.amountMinor), business.currency)}`],
    columns: [
      { label: "Date", width: 62 },
      { label: "Category", width: 118 },
      { label: "Payee", width: 96 },
      { label: "Paid from", width: 76 },
      { label: "Total", width: 70, align: "right" },
      { label: "Tax", width: 63, align: "right" },
    ],
    rows: expenses.map((expense: ExpenseDetail) => [
      expense.spentOn,
      expense.categoryName,
      expense.payee,
      expense.accountName,
      money(expense.amountMinor, business.currency).toFixed(2),
      money(expense.taxMinor, business.currency).toFixed(2),
    ]),
  });
}

export async function accountStatementPdf(
  db: Db,
  context: PermissionContext,
  accountId: string,
): Promise<Uint8Array> {
  const business = await businessOf(db, context);
  const statement = await accountStatement(db, context, accountId);
  return renderTablePdf({
    title: `${statement.account.code} ${statement.account.name} — ${business.name}`,
    subtitle: [`Currency ${business.currency}`, `Closing balance ${statement.closingLabel}`],
    columns: [
      { label: "Date", width: 52 },
      { label: "Entry", width: 40 },
      { label: "Memo", width: 155 },
      { label: "In", width: 82, align: "right" },
      { label: "Out", width: 82, align: "right" },
      { label: "Balance", width: 88, align: "right" },
    ],
    rows: statement.lines.map((line: AccountStatement["lines"][number]) => [
      line.date,
      line.entryNo,
      line.memo,
      money(line.debitMinor, business.currency).toFixed(2),
      money(line.creditMinor, business.currency).toFixed(2),
      money(line.balanceMinor, business.currency).toFixed(2),
    ]),
  });
}

/** One A4 table, repeated on a new page when the rows run out. */
async function renderTablePdf(options: {
  title: string;
  subtitle: string[];
  columns: { label: string; width: number; align?: "left" | "right" }[];
  rows: string[][];
}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const fontBytes = (name: string) => readFileSync(path.join(process.cwd(), "src", "lib", "fonts", name));
  const font = await pdf.embedFont(fontBytes("NotoSans-Regular.ttf"));
  const bold = await pdf.embedFont(fontBytes("NotoSans-Bold.ttf"));
  const page = () => {
    const created = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    created.drawText(options.title.slice(0, 90), {
      x: MARGIN,
      y: PAGE_HEIGHT - MARGIN - 16,
      size: 15,
      font: bold,
      color: rgb(0.08, 0.09, 0.1),
    });
    options.subtitle.forEach((line, index) => {
      created.drawText(line.slice(0, 110), {
        x: MARGIN,
        y: PAGE_HEIGHT - MARGIN - 36 - index * 13,
        size: 9,
        font,
        color: rgb(0.35, 0.36, 0.38),
      });
    });
    return created;
  };

  let sheet = page();
  let y = PAGE_HEIGHT - MARGIN - 68;
  const drawHeader = () => {
    let x = MARGIN;
    for (const column of options.columns) {
      sheet.drawText(column.label, { x, y, size: 8.5, font: bold, color: rgb(0.25, 0.26, 0.28) });
      x += column.width;
    }
    y -= 14;
  };
  drawHeader();

  for (const row of options.rows) {
    if (y < MARGIN + 18) {
      sheet = page();
      y = PAGE_HEIGHT - MARGIN - 68;
      drawHeader();
    }
    let x = MARGIN;
    row.forEach((cell, index) => {
      const column = options.columns[index]!;
      const text = String(cell ?? "").slice(0, 46);
      const width = font.widthOfTextAtSize(text, 8.5);
      sheet.drawText(text, {
        x: column.align === "right" ? x + column.width - 6 - width : x,
        y,
        size: 8.5,
        font,
        color: rgb(0.12, 0.13, 0.15),
      });
      x += column.width;
    });
    y -= 13;
  }

  const pages = pdf.getPages();
  pages.forEach((p, index) => {
    p.drawText(`${brand.name}  |  Page ${index + 1} of ${pages.length}`, { x: MARGIN, y: 18, size: 8, font, color: rgb(0.4, 0.42, 0.46) });
  });

  return pdf.save();
}
