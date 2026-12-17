/**
 * The customer statement as a file. Both exports read the same ledger object, so
 * the PDF and the spreadsheet always agree with the screen.
 */

import * as XLSX from "xlsx";
import { formatMoney } from "@/domain/money";
import { localDateIn } from "@/domain/report-period";
import { renderStatementPdf } from "@/domain/statement-pdf";
import { brand } from "@/lib/brand";
import { getCustomerLedger } from "./customer-ledger";
import { withTenant, type Db } from "./db";
import { businessSettings } from "./invoices";
import type { PermissionContext } from "./rbac";

async function ledgerWithBusiness(db: Db, context: PermissionContext, customerId: string) {
  const ledger = await getCustomerLedger(db, context, customerId);
  const business = await withTenant(db, context, (tx) => businessSettings(tx, context.businessId));
  return { ledger, business };
}

export async function customerStatementPdf(
  db: Db,
  context: PermissionContext,
  customerId: string,
): Promise<Uint8Array> {
  const { ledger, business } = await ledgerWithBusiness(db, context, customerId);
  return renderStatementPdf({
    businessName: business.name,
    businessAddress: business.address,
    businessTaxNumber: business.taxNumber,
    customerName: ledger.customer.name,
    customerPhone: ledger.customer.phone,
    customerEmail: ledger.customer.email,
    currency: ledger.currency,
    generatedAt: localDateIn(business.timezone, new Date(ledger.generatedAt)),
    balanceMinor: ledger.balanceMinor,
    creditLimitMinor: ledger.creditLimitMinor,
    ageing: ledger.ageing,
    entries: ledger.entries,
    brandName: brand.name,
  });
}

export async function customerStatementXlsx(
  db: Db,
  context: PermissionContext,
  customerId: string,
): Promise<Uint8Array> {
  const { ledger, business } = await ledgerWithBusiness(db, context, customerId);
  const money = (value: string | number | bigint) => Number(formatMoney(BigInt(value), ledger.currency).replace(/,/g, ""));

  const statement: (string | number)[][] = [
    [`Statement for ${ledger.customer.name}`],
    [`Currency`, ledger.currency],
    [`Generated`, localDateIn(business.timezone, new Date(ledger.generatedAt))],
    [],
    ["Date", "Description", "Reference", "Debit", "Credit", "Balance"],
    ...[...ledger.entries]
      .reverse()
      .map((entry) => [
        entry.date,
        entry.description,
        entry.reference,
        money(entry.debitMinor),
        money(entry.creditMinor),
        money(entry.balanceMinor),
      ]),
    [],
    ["Closing balance", "", "", "", "", money(ledger.balanceMinor)],
  ];

  const ageing: (string | number)[][] = [
    ["Ageing", "Amount"],
    ...ledger.ageing.map((bucket) => [bucket.label, money(bucket.minor)]),
    ["Total", money(ledger.balanceMinor)],
    [],
    ["Open invoices", "Due", "Balance"],
    ...ledger.openInvoices.map((invoice) => [invoice.number ?? "", invoice.dueDate ?? "", money(invoice.balanceMinor)]),
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(statement), "Statement");
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(ageing), "Ageing");
  const bytes = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new Uint8Array(bytes);
}
