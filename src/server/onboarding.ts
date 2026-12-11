/**
 * Onboarding service.
 *
 * The wizard writes to a real business row from the first step, so "save and
 * resume" is a database read, not a browser tab. Nothing is applied to the
 * business (categories, modules, sample rows) until `completeOnboarding`, which
 * runs in one transaction: a half-configured business is not a state we allow.
 *
 * Every write takes a verified `PermissionContext` (owner or admin through
 * `settings.update`) except the very first draft, which any signed-in, verified
 * user may create because they have no business context yet. The tenant id is
 * resolved from membership, never trusted from the body.
 */

import { findIndustry, INDUSTRIES, isIndustryId } from "@/domain/industry-templates";
import {
  currencyDecimals,
  findCountry,
  isSupportedCountry,
  timezonesForCountry,
} from "@/domain/countries";
import { CURRENCY_EXPONENTS } from "@/domain/money";
import { t } from "@/lib/i18n";
import { recordAudit } from "./audit";
import { createBusiness, listMembers, type BusinessSummary } from "./businesses";
import { withTenant, type Db, type Tx } from "./db";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import type { PermissionContext } from "./rbac";

export type TaxRateInput = { name: string; rateBp: number; isDefault?: boolean };

export type OnboardingInput = {
  name: string;
  country: string;
  currency: string;
  timezone: string;
  taxInclusive: boolean;
  taxRates: TaxRateInput[];
  fiscalYearStartMonth: number;
  invoiceNumberFormat: string;
  dateFormat: string;
  numberFormat: string;
  industry: string;
  industryAnswers: Record<string, string>;
  sampleData: boolean;
  step: number;
};

export type SavedTaxRate = { id: string; name: string; rateBp: number; isDefault: boolean };

export type OnboardingState = {
  business: BusinessSummary & {
    timezone: string;
    industry: string;
    taxInclusive: boolean;
    fiscalYearStartMonth: number;
    invoiceNumberFormat: string;
    dateFormat: string;
    numberFormat: string;
    onboardingStep: number;
    onboardingCompletedAt: string | null;
    trialStartedAt: string | null;
    trialEndsAt: string | null;
  };
  taxRates: SavedTaxRate[];
  industryAnswers: Record<string, string>;
  sampleData: boolean;
  sampleCounts: { customers: number; products: number; invoices: number };
};

const DATE_FORMATS = ["DD MMM YYYY", "DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD", "DD.MM.YYYY"] as const;
const NUMBER_FORMATS = ["1,234.56", "1 234,56", "1.234,56", "1,23,456.78"] as const;

function cleanName(value: string): string {
  const name = value.trim();
  if (name.length < 1 || name.length > 120) throw new ValidationError("Business name must be 1–120 characters");
  return name;
}

function cleanCountry(value: string): string {
  const country = value.trim().toUpperCase();
  if (!isSupportedCountry(country)) throw new ValidationError(`Unsupported country: ${country || "(empty)"}`);
  return country;
}

function cleanCurrency(value: string): string {
  const currency = value.trim().toUpperCase();
  if (!(currency in CURRENCY_EXPONENTS)) throw new ValidationError(`Unsupported currency: ${currency}`);
  return currency;
}

function cleanTimezones(country: string, timezone: string): string {
  const zone = timezone.trim();
  if (!zone || zone.length > 64) throw new ValidationError("Choose a time zone");
  // The country catalogue is the offer; a business may pick any zone from it.
  const known = timezonesForCountry(country).some((entry) => entry.id === zone);
  if (!known) throw new ValidationError(`Time zone ${zone} is not offered for ${country}`);
  return zone;
}

function cleanTaxRates(rates: TaxRateInput[]): TaxRateInput[] {
  if (!Array.isArray(rates) || rates.length < 1) throw new ValidationError("Keep at least one tax rate");
  if (rates.length > 8) throw new ValidationError("At most eight tax rates");
  const seen = new Set<string>();
  const cleaned = rates.map((rate) => {
    const name = String(rate.name ?? "").trim();
    if (name.length < 1 || name.length > 40) throw new ValidationError("Tax rate names must be 1–40 characters");
    if (seen.has(name.toLowerCase())) throw new ValidationError(`Tax rate "${name}" is listed twice`);
    seen.add(name.toLowerCase());
    const rateBp = Number(rate.rateBp);
    if (!Number.isInteger(rateBp) || rateBp < 0 || rateBp > 10000) {
      throw new ValidationError(`Tax rate "${name}" must be between 0% and 100%`);
    }
    return { name, rateBp, isDefault: Boolean(rate.isDefault) };
  });
  if (!cleaned.some((rate) => rate.isDefault)) cleaned[0]!.isDefault = true;
  // Exactly one default: the first one marked.
  let foundDefault = false;
  for (const rate of cleaned) {
    if (rate.isDefault && foundDefault) rate.isDefault = false;
    if (rate.isDefault) foundDefault = true;
  }
  return cleaned;
}

function cleanFormat(value: string, allowed: readonly string[], label: string): string {
  const chosen = value.trim();
  if (!allowed.includes(chosen)) throw new ValidationError(`Choose a ${label}`);
  return chosen;
}

function cleanInvoiceNumberFormat(value: string): string {
  const format = value.trim();
  if (format.length < 3 || format.length > 40) throw new ValidationError("Invoice format must be 3–40 characters");
  if (!format.includes("{SEQ")) throw new ValidationError("Invoice format must include a {SEQ} counter");
  return format;
}

function cleanIndustry(value: string): string {
  const industry = value.trim();
  if (!isIndustryId(industry)) throw new ValidationError(`Unknown industry: ${industry}`);
  return industry;
}

function cleanStep(value: unknown): number {
  const step = Number(value ?? 1);
  if (!Number.isInteger(step) || step < 1 || step > 5) throw new ValidationError("Invalid onboarding step");
  return step;
}

export function formatInvoiceNumber(format: string, year: number, sequence: number): string {
  return format
    .replace(/\{YYYY\}/g, String(year))
    .replace(/\{SEQ:(\d+)\}/g, (_, width: string) => String(sequence).padStart(Number(width), "0"))
    .replace(/\{SEQ\}/g, String(sequence));
}

export function trialDaysLeft(trialEndsAt: Date | string | null, now = new Date()): number {
  if (!trialEndsAt) return 0;
  const end = new Date(trialEndsAt).getTime();
  return Math.max(0, Math.ceil((end - now.getTime()) / (24 * 60 * 60 * 1000)));
}

/* ------------------------------------------------------------------- read */

type BusinessRow = {
  id: string;
  name: string;
  currency: string;
  country: string;
  role: "owner" | "admin" | "manager" | "sales" | "accountant" | "viewer";
  timezone: string;
  industry: string;
  tax_inclusive: boolean;
  fiscal_year_start_month: number;
  invoice_number_format: string;
  date_format: string;
  number_format: string;
  onboarding_step: number;
  onboarding_draft: {
    industryAnswers?: Record<string, string>;
    sampleData?: boolean;
    step?: number;
    taxRates?: { name: string; rateBp: number; isDefault?: boolean }[];
  } | null;
  onboarding_completed_at: Date | string | null;
  trial_started_at: Date | string | null;
  trial_ends_at: Date | string | null;
};

async function readBusiness(tx: Tx, userId: string, businessId: string): Promise<BusinessRow> {
  const rows = await tx.query<BusinessRow>(
    `select b.id, b.name, b.currency, b.country, m.role,
            b.timezone, b.industry, b.tax_inclusive, b.fiscal_year_start_month,
            b.invoice_number_format, b.date_format, b.number_format,
            b.onboarding_step, b.onboarding_draft, b.onboarding_completed_at,
            b.trial_started_at, b.trial_ends_at
       from businesses b
       join memberships m on m.business_id = b.id
      where b.id = $1 and m.user_id = $2`,
    [businessId, userId],
  );
  const row = rows[0];
  if (!row) throw new NotFoundError("Business not found");
  return row;
}

async function readTaxRates(tx: Tx): Promise<SavedTaxRate[]> {
  const rows = await tx.query<{ id: string; name: string; rate_bp: number; is_default: boolean }>(
    `select id, name, rate_bp, is_default from business_tax_rates order by is_default desc, name asc`,
  );
  return rows.map((row) => ({ id: row.id, name: row.name, rateBp: Number(row.rate_bp), isDefault: row.is_default }));
}

async function readSampleCounts(tx: Tx): Promise<{ customers: number; products: number; invoices: number }> {
  const rows = await tx.query<{ customers: string; products: string; invoices: string }>(
    `select (select count(*) from customers where is_sample)::text as customers,
            (select count(*) from products where is_sample)::text as products,
            (select count(*) from invoices where is_sample)::text as invoices`,
  );
  const row = rows[0];
  return {
    customers: Number(row?.customers ?? 0),
    products: Number(row?.products ?? 0),
    invoices: Number(row?.invoices ?? 0),
  };
}

/** The user's newest draft, else their newest completed business. */
export async function getOnboardingState(db: Db, userId: string): Promise<OnboardingState | null> {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('app.user_id', $1, true)", [userId]);
    const rows = await tx.query<{ id: string }>(
      `select b.id
         from businesses b
         join memberships m on m.business_id = b.id
        where m.user_id = $1
        order by (b.onboarding_completed_at is null) desc, b.created_at desc
        limit 1`,
      [userId],
    );
    const businessId = rows[0]?.id;
    if (!businessId) return null;

    await tx.query("select set_config('app.business_id', $1, true)", [businessId]);
    const business = await readBusiness(tx, userId, businessId);
    const savedRates = await readTaxRates(tx);
    const draft = business.onboarding_draft ?? {};
    const taxRates: SavedTaxRate[] =
      savedRates.length > 0
        ? savedRates
        : Array.isArray(draft.taxRates)
          ? (draft.taxRates as SavedTaxRate[]).map((rate, index) => ({
              id: `draft-${index}`,
              name: String(rate.name),
              rateBp: Number(rate.rateBp),
              isDefault: Boolean(rate.isDefault),
            }))
          : [];
    const sampleCounts = await readSampleCounts(tx);
    return {
      business: {
        id: business.id,
        name: business.name,
        currency: business.currency,
        country: business.country,
        role: business.role,
        timezone: business.timezone,
        industry: business.industry,
        taxInclusive: business.tax_inclusive,
        fiscalYearStartMonth: Number(business.fiscal_year_start_month),
        invoiceNumberFormat: business.invoice_number_format,
        dateFormat: business.date_format,
        numberFormat: business.number_format,
        onboardingStep: Number(business.onboarding_step),
        onboardingCompletedAt: business.onboarding_completed_at
          ? new Date(business.onboarding_completed_at).toISOString()
          : null,
        trialStartedAt: business.trial_started_at ? new Date(business.trial_started_at).toISOString() : null,
        trialEndsAt: business.trial_ends_at ? new Date(business.trial_ends_at).toISOString() : null,
      },
      taxRates,
      industryAnswers: draft.industryAnswers ?? {},
      sampleData: Boolean(draft.sampleData),
      sampleCounts,
    };
  });
}

/* ------------------------------------------------------------------ write */

/**
 * Create the draft business, or update the draft the user already has. No
 * categories or sample rows are written here; those belong to completion.
 *
 * Concurrency: the draft is one row and this is a whole-row update, so two tabs
 * or devices editing the same draft are last-write-wins. There is no version
 * column and no conflict message; the later save replaces the earlier one.
 */
export async function saveOnboardingDraft(
  db: Db,
  userId: string,
  input: Partial<OnboardingInput> & { businessId?: string },
): Promise<{ businessId: string; step: number }> {
  const country = cleanCountry(input.country ?? "AE");
  const defaults = findCountry(country);
  const name = cleanName(input.name ?? "");
  const currency = cleanCurrency(input.currency ?? defaults.currency);
  const timezone = cleanTimezones(country, input.timezone ?? defaults.timezones[0]!.id);
  const taxRates = input.taxRates ? cleanTaxRates(input.taxRates) : defaults.taxRates.map((rate) => ({ ...rate }));
  const taxInclusive = Boolean(input.taxInclusive);
  const fiscalYearStartMonth = Number(input.fiscalYearStartMonth ?? defaults.fiscalYearStartMonth);
  if (!Number.isInteger(fiscalYearStartMonth) || fiscalYearStartMonth < 1 || fiscalYearStartMonth > 12) {
    throw new ValidationError("Fiscal year start must be a month");
  }
  const invoiceNumberFormat = cleanInvoiceNumberFormat(input.invoiceNumberFormat ?? defaults.invoiceNumberFormat);
  const dateFormat = cleanFormat(input.dateFormat ?? defaults.dateFormat, DATE_FORMATS, "date format");
  const numberFormat = cleanFormat(input.numberFormat ?? defaults.numberFormat, NUMBER_FORMATS, "number format");
  const industry = cleanIndustry(input.industry ?? "other");
  const step = cleanStep(input.step ?? 1);
  const industryAnswers = input.industryAnswers ?? {};
  if (typeof industryAnswers !== "object" || Array.isArray(industryAnswers)) {
    throw new ValidationError("Industry answers must be an object");
  }
  const answerEntries = Object.entries(industryAnswers).map(([key, value]) => [key, String(value)] as const);
  if (answerEntries.length > 20) throw new ValidationError("Too many answers");
  const sampleData = Boolean(input.sampleData);

  let businessId = input.businessId;
  if (businessId) {
    const owned = await db.transaction(async (tx) => {
      await tx.query("select set_config('app.business_id', $1, true)", [businessId]);
      await tx.query("select set_config('app.user_id', $1, true)", [userId]);
      const rows = await tx.query<{ role: string; onboarding_completed_at: Date | string | null }>(
        `select m.role, b.onboarding_completed_at
           from businesses b join memberships m on m.business_id = b.id
          where b.id = $1 and m.user_id = $2`,
        [businessId, userId],
      );
      return rows[0];
    });
    if (!owned) throw new NotFoundError("Business not found");
    if (!["owner", "admin"].includes(owned.role)) throw new ValidationError("Only an owner can finish setup");
    if (owned.onboarding_completed_at) throw new ConflictError("This business has already finished setup");
  } else {
    const created = await createBusiness(db, userId, { name, currency, country });
    businessId = created.id;
    await db.transaction(async (tx) => {
      await tx.query("select set_config('app.business_id', $1, true)", [businessId]);
      await tx.query("select set_config('app.user_id', $1, true)", [userId]);
      await recordAudit(tx, {
        businessId: businessId!,
        actorUserId: userId,
        action: "onboarding.start",
        entity: "business",
        entityId: businessId!,
        after: { name, country, currency },
      });
    });
  }

  await db.transaction(async (tx) => {
    await tx.query("select set_config('app.business_id', $1, true)", [businessId]);
    await tx.query("select set_config('app.user_id', $1, true)", [userId]);
    await tx.query(
      `update businesses
          set name = $2, country = $3, currency = $4, timezone = $5, tax_inclusive = $6,
              fiscal_year_start_month = $7, invoice_number_format = $8, date_format = $9,
              number_format = $10, industry = $11, onboarding_step = $12,
              onboarding_draft = $13::jsonb, updated_at = now()
        where id = $1`,
      [
        businessId,
        name,
        country,
        currency,
        timezone,
        taxInclusive,
        fiscalYearStartMonth,
        invoiceNumberFormat,
        dateFormat,
        numberFormat,
        industry,
        step,
        JSON.stringify({
          industryAnswers: Object.fromEntries(answerEntries),
          sampleData,
          step,
          taxRates,
          taxInclusive,
          timezone,
          fiscalYearStartMonth,
          invoiceNumberFormat,
          dateFormat,
          numberFormat,
          currency,
        }),
      ],
    );
  });

  return { businessId, step };
}

export type ChecklistItem = {
  id: "product" | "customer" | "invoice" | "member";
  labelKey: string;
  hintKey: string;
  done: boolean;
  count: number;
  href: string;
};

export async function readChecklist(db: Db, context: PermissionContext): Promise<ChecklistItem[]> {
  return withTenant(db, context, async (tx) => {
    const counts = await tx.query<{ products: string; customers: string; invoices: string; members: string }>(
      `select (select count(*) from products where active)::text as products,
              (select count(*) from customers)::text as customers,
              (select count(*) from invoices)::text as invoices,
              (select count(*) from memberships)::text as members`,
    );
    const row = counts[0];
    const products = Number(row?.products ?? 0);
    const customers = Number(row?.customers ?? 0);
    const invoices = Number(row?.invoices ?? 0);
    const members = Number(row?.members ?? 0);
    return [
      { id: "product", labelKey: "checklist.addProduct", hintKey: "checklist.addProductHint", done: products > 0, count: products, href: "/inventory" },
      { id: "customer", labelKey: "checklist.addCustomer", hintKey: "checklist.addCustomerHint", done: customers > 0, count: customers, href: "/customers" },
      { id: "invoice", labelKey: "checklist.createInvoice", hintKey: "checklist.createInvoiceHint", done: invoices > 0, count: invoices, href: "/sales/new" },
      { id: "member", labelKey: "checklist.inviteStaff", hintKey: "checklist.inviteStaffHint", done: members > 1, count: members, href: "/account" },
    ];
  });
}

/**
 * Apply the template and start the trial. One transaction: settings, reference
 * rows, sample data, trial clock and audit either all exist or none do.
 */
export async function completeOnboarding(
  db: Db,
  userId: string,
  businessId: string,
  input: Partial<OnboardingInput>,
): Promise<{ trialEndsAt: string; sampleLoaded: boolean }> {
  const country = cleanCountry(input.country ?? "AE");
  const defaults = findCountry(country);
  const industry = cleanIndustry(input.industry ?? "other");
  const template = findIndustry(industry);
  const taxRates = cleanTaxRates(
    input.taxRates ?? defaults.taxRates.map((rate) => ({ ...rate })),
  );
  const industryAnswers = Object.fromEntries(
    Object.entries(input.industryAnswers ?? {}).map(([key, value]) => [key, String(value)]),
  );
  const sampleData = Boolean(input.sampleData);

  return db.transaction(async (tx) => {
    await tx.query("select set_config('app.business_id', $1, true)", [businessId]);
    await tx.query("select set_config('app.user_id', $1, true)", [userId]);

    const owner = await tx.query<{ role: string; onboarding_completed_at: Date | string | null; currency: string }>(
      `select m.role, b.onboarding_completed_at, b.currency
         from businesses b join memberships m on m.business_id = b.id
        where b.id = $1 and m.user_id = $2`,
      [businessId, userId],
    );
    const row = owner[0];
    if (!row) throw new NotFoundError("Business not found");
    if (!["owner", "admin"].includes(row.role)) throw new ValidationError("Only an owner can finish setup");
    if (row.onboarding_completed_at) throw new ConflictError("This business has already finished setup");

    const taxInclusive = Boolean(input.taxInclusive);
    const fiscalYearStartMonth = Number(input.fiscalYearStartMonth ?? defaults.fiscalYearStartMonth);
    const invoiceNumberFormat = cleanInvoiceNumberFormat(input.invoiceNumberFormat ?? defaults.invoiceNumberFormat);
    const dateFormat = cleanFormat(input.dateFormat ?? defaults.dateFormat, DATE_FORMATS, "date format");
    const numberFormat = cleanFormat(input.numberFormat ?? defaults.numberFormat, NUMBER_FORMATS, "number format");
    const timezone = cleanTimezones(country, input.timezone ?? defaults.timezones[0]!.id);

    await tx.query(
      `update businesses
          set country = $2, currency = $3, timezone = $4, tax_inclusive = $5,
              fiscal_year_start_month = $6, invoice_number_format = $7, date_format = $8,
              number_format = $9, industry = $10, onboarding_step = 5,
              onboarding_draft = $11::jsonb, onboarding_completed_at = now(),
              trial_started_at = now(), trial_ends_at = now() + interval '10 days',
              updated_at = now()
        where id = $1`,
      [
        businessId,
        country,
        row.currency,
        timezone,
        taxInclusive,
        fiscalYearStartMonth,
        invoiceNumberFormat,
        dateFormat,
        numberFormat,
        industry,
        JSON.stringify({ industryAnswers, sampleData, step: 5 }),
      ],
    );

    // Reference rows are copied, not referenced: editing them later never
    // changes the catalogue.
    await tx.query(`delete from business_tax_rates`);
    const rateIds = new Map<string, string>();
    for (const rate of taxRates) {
      const inserted = await tx.query<{ id: string }>(
        `insert into business_tax_rates (business_id, name, rate_bp, is_default)
         values ($1, $2, $3, $4) returning id`,
        [businessId, rate.name, rate.rateBp, rate.isDefault ?? false],
      );
      rateIds.set(rate.name, inserted[0]!.id);
    }
    const defaultRate = taxRates.find((rate) => rate.isDefault) ?? taxRates[0]!;

    const categoryIds = new Map<string, string>();
    for (const categoryKey of template.categories) {
      const inserted = await tx.query<{ id: string }>(
        `insert into business_categories (business_id, name) values ($1, $2)
         on conflict (business_id, name) do update set name = excluded.name
         returning id`,
        [businessId, t(categoryKey)],
      );
      categoryIds.set(categoryKey, inserted[0]!.id);
    }

    for (const unit of template.units) {
      await tx.query(
        `insert into business_units (business_id, name, symbol) values ($1, $2, $3)
         on conflict (business_id, name) do update set symbol = excluded.symbol`,
        [businessId, t(unit.name), unit.symbol],
      );
    }

    for (const module of template.modules) {
      await tx.query(
        `insert into business_modules (business_id, module, enabled) values ($1, $2, true)
         on conflict (business_id, module) do update set enabled = true`,
        [businessId, module],
      );
    }

    for (const field of template.customFields) {
      await tx.query(
        `insert into business_custom_fields (business_id, entity, key, label, kind, options)
         values ($1, $2, $3, $4, $5, $6::jsonb)
         on conflict (business_id, entity, key) do update set label = excluded.label`,
        [
          businessId,
          field.entity,
          field.key,
          t(field.labelKey),
          field.kind,
          JSON.stringify(field.options ?? []),
        ],
      );
    }

    let sampleLoaded = false;
    if (sampleData) {
      await insertSampleData(
        tx,
        businessId,
        template.id,
        categoryIds,
        rateIds,
        defaultRate,
        row.currency,
        invoiceNumberFormat,
      );
      sampleLoaded = true;
    }

    await recordAudit(tx, {
      businessId,
      actorUserId: userId,
      action: "onboarding.complete",
      entity: "business",
      entityId: businessId,
      after: {
        country,
        industry,
        taxInclusive,
        taxRates: taxRates.map((rate) => ({ name: rate.name, rateBp: rate.rateBp })),
        sampleData,
      },
    });

    const trial = await tx.query<{ trial_ends_at: Date | string }>(
      `select trial_ends_at from businesses where id = $1`,
      [businessId],
    );
    return {
      trialEndsAt: new Date(trial[0]!.trial_ends_at).toISOString(),
      sampleLoaded,
    };
  });
}

/* ------------------------------------------------------------- sample data */

async function insertSampleData(
  tx: Tx,
  businessId: string,
  industry: string,
  categoryIds: Map<string, string>,
  rateIds: Map<string, string>,
  defaultRate: TaxRateInput,
  currency: string,
  invoiceNumberFormat: string,
): Promise<void> {
  const template = findIndustry(industry);
  const customerIds: string[] = [];
  for (const customer of template.sample.customers) {
    const inserted = await tx.query<{ id: string }>(
      `insert into customers (business_id, name, phone, notes, is_sample)
       values ($1, $2, $3, $4, true) returning id`,
      [businessId, customer.name, customer.phone, "Sample customer"],
    );
    customerIds.push(inserted[0]!.id);
  }

  const productIds: string[] = [];
  for (const product of template.sample.products) {
    const rateName = product.taxRateName ?? defaultRate.name;
    const rateId = rateIds.get(rateName) ?? rateIds.get(defaultRate.name) ?? null;
    const inserted = await tx.query<{ id: string }>(
      `insert into products (business_id, name, sku, category_id, unit, price_minor, cost_minor, tax_rate_id, custom_fields, is_sample)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, true) returning id`,
      [
        businessId,
        product.name,
        product.sku ?? "",
        categoryIds.get(product.category) ?? null,
        t(product.unit),
        product.priceMinor,
        product.costMinor,
        rateId,
        JSON.stringify(product.customFields ?? {}),
      ],
    );
    productIds.push(inserted[0]!.id);
  }

  for (const member of template.sample.staff) {
    await tx.query(
      `insert into business_staff (business_id, name, role, is_sample) values ($1, $2, $3, true)`,
      [businessId, member.name, member.role],
    );
  }

  let sequence = 1;
  const year = new Date().getUTCFullYear();
  for (const invoice of template.sample.invoices) {
    const lines = invoice.lines.map((line) => {
      const product = template.sample.products[line.product]!;
      return {
        productId: productIds[line.product]!,
        description: product.name,
        quantity: line.quantity,
        unitPriceMinor: product.priceMinor,
        taxRateBp: defaultRate.rateBp,
        totalMinor: product.priceMinor * line.quantity,
      };
    });
    const subtotal = lines.reduce((sum, line) => sum + line.totalMinor, 0);
    const tax = lines.reduce((sum, line) => sum + Math.round((line.totalMinor * line.taxRateBp) / 10000), 0);
    const inserted = await tx.query<{ id: string }>(
      // Sample invoices are finalized facts with a number: the sales screens
      // list them without a special case for "example" rows.
      `insert into invoices
         (business_id, number, series, customer_id, issue_date, due_date,
          subtotal_minor, net_minor, tax_minor, total_minor, currency, notes,
          finalized_at, is_sample)
       values ($1, $2, 'INV', $3, current_date, current_date,
               $4, $4, $5, $6, $7, $8, now(), true) returning id`,
      [
        businessId,
        formatInvoiceNumber(invoiceNumberFormat, year, sequence),
        customerIds[invoice.customer] ?? null,
        subtotal,
        tax,
        subtotal + tax,
        currency,
        "Sample invoice",
      ],
    );
    for (const line of lines) {
      await tx.query(
        `insert into invoice_lines (business_id, invoice_id, product_id, description, quantity, unit_price_minor, tax_rate_bp, line_total_minor)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [businessId, inserted[0]!.id, line.productId, line.description, line.quantity, line.unitPriceMinor, line.taxRateBp, line.totalMinor],
      );
    }
    sequence += 1;
  }
}

/** Load or remove every sample row. Real rows are never touched. */
export async function setSampleData(
  db: Db,
  context: PermissionContext,
  enabled: boolean,
): Promise<{ customers: number; products: number; invoices: number }> {
  return withTenant(db, context, async (tx) => {
    if (enabled) {
      const business = await tx.query<{ industry: string; currency: string; invoice_number_format: string }>(
        `select industry, currency, invoice_number_format from businesses where id = $1`,
        [context.businessId],
      );
      const row = business[0];
      if (!row) throw new NotFoundError("Business not found");
      const rates = await readTaxRates(tx);
      const defaultRate = rates.find((rate) => rate.isDefault) ?? rates[0];
      if (!defaultRate) throw new ValidationError("Add a tax rate before loading sample data");
      const categories = await tx.query<{ id: string; name: string }>(
        `select id, name from business_categories`,
      );
      const categoryIds = new Map<string, string>();
      for (const template of INDUSTRIES) {
        for (const key of template.categories) {
          const found = categories.find((category) => category.name === t(key));
          if (found) categoryIds.set(key, found.id);
        }
      }
      const rateIds = new Map(rates.map((rate) => [rate.name, rate.id]));
      await insertSampleData(
        tx,
        context.businessId,
        row.industry,
        categoryIds,
        rateIds,
        { name: defaultRate.name, rateBp: defaultRate.rateBp, isDefault: true },
        row.currency,
        row.invoice_number_format,
      );
    } else {
      await tx.query(`delete from invoices where is_sample`);
      await tx.query(`delete from products where is_sample`);
      await tx.query(`delete from customers where is_sample`);
      await tx.query(`delete from business_staff where is_sample`);
    }

    const counts = await readSampleCounts(tx);
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: enabled ? "sample_data.load" : "sample_data.remove",
      entity: "business",
      entityId: context.businessId,
      after: enabled ? counts : { removed: true, ...counts },
    });
    return counts;
  });
}

/** Trial status for the dashboard, from the stored clock only. */
export async function readTrial(db: Db, context: PermissionContext): Promise<{ endsAt: Date | null; daysLeft: number }> {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ trial_ends_at: Date | string | null }>(
      `select trial_ends_at from businesses where id = $1`,
      [context.businessId],
    );
    const ends = rows[0]?.trial_ends_at ? new Date(rows[0].trial_ends_at) : null;
    return { endsAt: ends, daysLeft: trialDaysLeft(ends) };
  });
}

/** For the dashboard: counts of the user's own and sample rows. */
export async function readOverview(
  db: Db,
  context: PermissionContext,
): Promise<{ counts: { products: number; customers: number; invoices: number; members: number }; sample: { customers: number; products: number; invoices: number } }> {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ products: string; customers: string; invoices: string; members: string }>(
      `select (select count(*) from products)::text as products,
              (select count(*) from customers)::text as customers,
              (select count(*) from invoices)::text as invoices,
              (select count(*) from memberships)::text as members`,
    );
    const row = rows[0];
    return {
      counts: {
        products: Number(row?.products ?? 0),
        customers: Number(row?.customers ?? 0),
        invoices: Number(row?.invoices ?? 0),
        members: Number(row?.members ?? 0),
      },
      sample: await readSampleCounts(tx),
    };
  });
}

export { currencyDecimals, listMembers };
