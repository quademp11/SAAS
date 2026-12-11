/**
 * The posting and presentation settings behind an invoice. The owner picks
 * which accounts receive a sale, a payment and a credit note — that is the
 * "editable default chart" the plan asks for — and what the PDF shows.
 */

import { ValidationError } from "./errors";
import { withTenant, type Db, type Tx } from "./db";
import type { PermissionContext } from "./rbac";

export type InvoiceTemplate = {
  accent?: string;
  showLogo?: boolean;
  footer?: string;
  showSku?: boolean;
};

function text(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

function accountField(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^[0-9a-f-]{36}$/i.test(value.trim())) {
    throw new ValidationError(`${field} must be an account id`);
  }
  return value.trim();
}

export async function getInvoiceSettings(db: Db, context: PermissionContext) {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<Record<string, string | boolean | Record<string, unknown>>>(
      `select invoice_number_format, credit_note_number_format, invoice_terms, invoice_footer,
              invoice_template, tax_number, address, receivable_account_id, revenue_account_id,
              tax_account_id, advance_account_id
         from businesses where id = $1`,
      [context.businessId],
    );
    const row = rows[0];
    if (!row) throw new ValidationError("Business not found");

    const accounts = await tx.query<{ id: string; code: string; name: string; type: string }>(
      `select id, code, name, type from accounts where business_id = $1 order by code asc`,
      [context.businessId],
    );

    return {
      invoiceNumberFormat: String(row.invoice_number_format),
      creditNoteNumberFormat: String(row.credit_note_number_format),
      terms: String(row.invoice_terms),
      footer: String(row.invoice_footer),
      template: (row.invoice_template as InvoiceTemplate) ?? {},
      taxNumber: String(row.tax_number ?? ""),
      address: String(row.address ?? ""),
      accounts: {
        receivable: String(row.receivable_account_id),
        revenue: String(row.revenue_account_id),
        tax: String(row.tax_account_id),
        advance: String(row.advance_account_id),
      },
      accountList: accounts,
    };
  });
}

export async function updateInvoiceSettings(
  db: Db,
  context: PermissionContext,
  input: {
    invoiceNumberFormat?: unknown;
    creditNoteNumberFormat?: unknown;
    terms?: unknown;
    footer?: unknown;
    template?: unknown;
    taxNumber?: unknown;
    address?: unknown;
    accounts?: unknown;
  },
) {
  return withTenant(db, context, async (tx) => {
    const current = await tx.query<{ receivable_account_id: string; revenue_account_id: string; tax_account_id: string; advance_account_id: string }>(
      `select receivable_account_id, revenue_account_id, tax_account_id, advance_account_id
         from businesses where id = $1 for update`,
      [context.businessId],
    );
    const row = current[0];
    if (!row) throw new ValidationError("Business not found");

    const accounts = (input.accounts ?? {}) as Record<string, unknown>;
    const receivable = accounts.receivable === undefined ? row.receivable_account_id : accountField(accounts.receivable, "receivable account");
    const revenue = accounts.revenue === undefined ? row.revenue_account_id : accountField(accounts.revenue, "revenue account");
    const tax = accounts.tax === undefined ? row.tax_account_id : accountField(accounts.tax, "tax account");
    const advance = accounts.advance === undefined ? row.advance_account_id : accountField(accounts.advance, "advance account");

    const ids = [receivable, revenue, tax, advance];
    const found = await tx.query<{ id: string }>(
      `select id from accounts where business_id = $1 and id = any($2::uuid[])`,
      [context.businessId, [...new Set(ids)]],
    );
    if (new Set(found.map((entry) => entry.id)).size !== new Set(ids).size) {
      throw new ValidationError("Every posting account must belong to this business");
    }

    const template =
      input.template === undefined
        ? undefined
        : (() => {
            const raw = input.template as Record<string, unknown>;
            if (typeof raw !== "object" || raw === null) throw new ValidationError("template must be an object");
            const accent = typeof raw.accent === "string" ? raw.accent.trim() : undefined;
            if (accent !== undefined && accent !== "" && !/^#[0-9a-f]{6}$/i.test(accent)) {
              throw new ValidationError("The accent colour must be a hex value like #1f6f5c");
            }
            return {
              ...(accent ? { accent } : {}),
              showLogo: raw.showLogo !== false,
              footer: text(raw.footer, 300),
              showSku: raw.showSku === true,
            } satisfies InvoiceTemplate;
          })();

    const numberFormat = (value: unknown, fallback: string, field: string) => {
      if (value === undefined) return fallback;
      const format = text(value, 60);
      if (!format.includes("{SEQ")) throw new ValidationError(`${field} must contain {SEQ} so numbers stay unique`);
      return format;
    };
    const formatRows = await tx.query<{ invoice_number_format: string; credit_note_number_format: string }>(
      `select invoice_number_format, credit_note_number_format from businesses where id = $1`,
      [context.businessId],
    );
    const formats = formatRows[0]!;

    await tx.query(
      `update businesses set
         invoice_number_format = $2,
         credit_note_number_format = $3,
         invoice_terms = coalesce($4, invoice_terms),
         invoice_footer = coalesce($5, invoice_footer),
         invoice_template = coalesce($6::jsonb, invoice_template),
         tax_number = coalesce($7, tax_number),
         address = coalesce($8, address),
         receivable_account_id = $9,
         revenue_account_id = $10,
         tax_account_id = $11,
         advance_account_id = $12
       where id = $1`,
      [
        context.businessId,
        numberFormat(input.invoiceNumberFormat, formats.invoice_number_format, "Invoice number format"),
        numberFormat(input.creditNoteNumberFormat, formats.credit_note_number_format, "Credit note number format"),
        input.terms === undefined ? null : text(input.terms, 2000),
        input.footer === undefined ? null : text(input.footer, 500),
        template === undefined ? null : JSON.stringify(template),
        input.taxNumber === undefined ? null : text(input.taxNumber, 40),
        input.address === undefined ? null : text(input.address, 300),
        receivable,
        revenue,
        tax,
        advance,
      ],
    );

    return getInvoiceSettings(db, context);
  });
}

/** Used only by the settings form to list selectable accounts. */
export async function accountOptions(tx: Tx, businessId: string) {
  return tx.query<{ id: string; code: string; name: string; type: string }>(
    `select id, code, name, type from accounts where business_id = $1 order by code asc`,
    [businessId],
  );
}
