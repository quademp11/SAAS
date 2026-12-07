/**
 * Country defaults, as data.
 *
 * A country decides the currency, its decimal places, what the tax is called
 * (VAT, GST, sales tax), the usual rates, the time zones, the date and number
 * formats and the payment methods offered. No component may branch on a country
 * code; screens read this catalogue through the functions below.
 *
 * Adding a country is one entry here, never a code change anywhere else.
 */

import { CURRENCY_EXPONENTS } from "./money";

export type TaxDefault = { name: string; rateBp: number; isDefault?: boolean };

export type Country = {
  code: string;
  nameKey: string;
  currency: string;
  /** BCP-47 locale used for formatting; the business can override later. */
  locale: string;
  /** Label for the tax itself: "VAT", "GST", "Sales tax", "None". */
  taxLabelKey: string;
  taxRates: readonly TaxDefault[];
  /** IANA zones offered first for this country. */
  timezones: readonly { id: string; label: string }[];
  dateFormat: string;
  numberFormat: string;
  invoiceNumberFormat: string;
  paymentMethods: readonly { id: string; labelKey: string }[];
  fiscalYearStartMonth: number;
};

const PAYMENTS_STANDARD = [
  { id: "cash", labelKey: "payment.cash" },
  { id: "card", labelKey: "payment.card" },
  { id: "bank", labelKey: "payment.bank" },
  { id: "on_account", labelKey: "payment.onAccount" },
  { id: "wallet", labelKey: "payment.wallet" },
] as const;

export const COUNTRIES: readonly Country[] = [
  {
    code: "AE",
    nameKey: "country.AE",
    currency: "AED",
    locale: "en-AE",
    taxLabelKey: "tax.vat",
    taxRates: [
      { name: "VAT 5%", rateBp: 500, isDefault: true },
      { name: "Zero-rated", rateBp: 0 },
    ],
    timezones: [{ id: "Asia/Dubai", label: "Asia/Dubai · GST (UTC+4)" }],
    dateFormat: "DD MMM YYYY",
    numberFormat: "1,234.56",
    invoiceNumberFormat: "INV-{YYYY}-{SEQ:5}",
    paymentMethods: PAYMENTS_STANDARD,
    fiscalYearStartMonth: 1,
  },
  {
    code: "SA",
    nameKey: "country.SA",
    currency: "SAR",
    locale: "en-SA",
    taxLabelKey: "tax.vat",
    taxRates: [
      { name: "VAT 15%", rateBp: 1500, isDefault: true },
      { name: "Zero-rated", rateBp: 0 },
    ],
    timezones: [{ id: "Asia/Riyadh", label: "Asia/Riyadh · AST (UTC+3)" }],
    dateFormat: "DD MMM YYYY",
    numberFormat: "1,234.56",
    invoiceNumberFormat: "INV-{YYYY}-{SEQ:5}",
    paymentMethods: PAYMENTS_STANDARD,
    fiscalYearStartMonth: 1,
  },
  {
    code: "PK",
    nameKey: "country.PK",
    currency: "PKR",
    locale: "en-PK",
    taxLabelKey: "tax.salesTax",
    taxRates: [
      { name: "GST 18%", rateBp: 1800, isDefault: true },
      { name: "Exempt", rateBp: 0 },
    ],
    timezones: [{ id: "Asia/Karachi", label: "Asia/Karachi · PKT (UTC+5)" }],
    dateFormat: "DD/MM/YYYY",
    numberFormat: "1,234.56",
    invoiceNumberFormat: "INV-{YYYY}-{SEQ:5}",
    paymentMethods: PAYMENTS_STANDARD,
    fiscalYearStartMonth: 7,
  },
  {
    code: "IN",
    nameKey: "country.IN",
    currency: "INR",
    locale: "en-IN",
    taxLabelKey: "tax.gst",
    taxRates: [
      { name: "GST 18%", rateBp: 1800, isDefault: true },
      { name: "GST 12%", rateBp: 1200 },
      { name: "GST 5%", rateBp: 500 },
      { name: "Exempt", rateBp: 0 },
    ],
    timezones: [{ id: "Asia/Kolkata", label: "Asia/Kolkata · IST (UTC+5:30)" }],
    dateFormat: "DD/MM/YYYY",
    numberFormat: "1,23,456.78",
    invoiceNumberFormat: "INV/{YYYY}/{SEQ:4}",
    paymentMethods: PAYMENTS_STANDARD,
    fiscalYearStartMonth: 4,
  },
  {
    code: "GB",
    nameKey: "country.GB",
    currency: "GBP",
    locale: "en-GB",
    taxLabelKey: "tax.vat",
    taxRates: [
      { name: "VAT 20%", rateBp: 2000, isDefault: true },
      { name: "VAT 5%", rateBp: 500 },
      { name: "Zero-rated", rateBp: 0 },
    ],
    timezones: [{ id: "Europe/London", label: "Europe/London · GMT/BST" }],
    dateFormat: "DD/MM/YYYY",
    numberFormat: "1,234.56",
    invoiceNumberFormat: "INV-{YYYY}-{SEQ:5}",
    paymentMethods: PAYMENTS_STANDARD,
    fiscalYearStartMonth: 4,
  },
  {
    code: "US",
    nameKey: "country.US",
    currency: "USD",
    locale: "en-US",
    taxLabelKey: "tax.salesTax",
    taxRates: [
      { name: "Sales tax 8%", rateBp: 800, isDefault: true },
      { name: "No tax", rateBp: 0 },
    ],
    timezones: [
      { id: "America/New_York", label: "America/New_York · ET" },
      { id: "America/Chicago", label: "America/Chicago · CT" },
      { id: "America/Denver", label: "America/Denver · MT" },
      { id: "America/Los_Angeles", label: "America/Los_Angeles · PT" },
    ],
    dateFormat: "MM/DD/YYYY",
    numberFormat: "1,234.56",
    invoiceNumberFormat: "INV-{YYYY}-{SEQ:5}",
    paymentMethods: PAYMENTS_STANDARD,
    fiscalYearStartMonth: 1,
  },
  {
    code: "DE",
    nameKey: "country.DE",
    currency: "EUR",
    locale: "de-DE",
    taxLabelKey: "tax.vat",
    taxRates: [
      { name: "VAT 19%", rateBp: 1900, isDefault: true },
      { name: "VAT 7%", rateBp: 700 },
      { name: "Zero-rated", rateBp: 0 },
    ],
    timezones: [{ id: "Europe/Berlin", label: "Europe/Berlin · CET/CEST" }],
    dateFormat: "DD.MM.YYYY",
    numberFormat: "1.234,56",
    invoiceNumberFormat: "RE-{YYYY}-{SEQ:5}",
    paymentMethods: PAYMENTS_STANDARD,
    fiscalYearStartMonth: 1,
  },
  {
    code: "FR",
    nameKey: "country.FR",
    currency: "EUR",
    locale: "fr-FR",
    taxLabelKey: "tax.vat",
    taxRates: [
      { name: "VAT 20%", rateBp: 2000, isDefault: true },
      { name: "VAT 10%", rateBp: 1000 },
      { name: "VAT 5.5%", rateBp: 550 },
    ],
    timezones: [{ id: "Europe/Paris", label: "Europe/Paris · CET/CEST" }],
    dateFormat: "DD/MM/YYYY",
    numberFormat: "1 234,56",
    invoiceNumberFormat: "FA-{YYYY}-{SEQ:5}",
    paymentMethods: PAYMENTS_STANDARD,
    fiscalYearStartMonth: 1,
  },
  {
    code: "AU",
    nameKey: "country.AU",
    currency: "AUD",
    locale: "en-AU",
    taxLabelKey: "tax.gst",
    taxRates: [
      { name: "GST 10%", rateBp: 1000, isDefault: true },
      { name: "GST-free", rateBp: 0 },
    ],
    timezones: [
      { id: "Australia/Sydney", label: "Australia/Sydney · AEST/AEDT" },
      { id: "Australia/Perth", label: "Australia/Perth · AWST" },
    ],
    dateFormat: "DD/MM/YYYY",
    numberFormat: "1,234.56",
    invoiceNumberFormat: "INV-{YYYY}-{SEQ:5}",
    paymentMethods: PAYMENTS_STANDARD,
    fiscalYearStartMonth: 7,
  },
  {
    code: "CA",
    nameKey: "country.CA",
    currency: "CAD",
    locale: "en-CA",
    taxLabelKey: "tax.gst",
    taxRates: [
      { name: "GST 5%", rateBp: 500, isDefault: true },
      { name: "HST 13%", rateBp: 1300 },
      { name: "Zero-rated", rateBp: 0 },
    ],
    timezones: [
      { id: "America/Toronto", label: "America/Toronto · ET" },
      { id: "America/Vancouver", label: "America/Vancouver · PT" },
    ],
    dateFormat: "YYYY-MM-DD",
    numberFormat: "1,234.56",
    invoiceNumberFormat: "INV-{YYYY}-{SEQ:5}",
    paymentMethods: PAYMENTS_STANDARD,
    fiscalYearStartMonth: 1,
  },
  {
    code: "NG",
    nameKey: "country.NG",
    currency: "NGN",
    locale: "en-NG",
    taxLabelKey: "tax.vat",
    taxRates: [
      { name: "VAT 7.5%", rateBp: 750, isDefault: true },
      { name: "Zero-rated", rateBp: 0 },
    ],
    timezones: [{ id: "Africa/Lagos", label: "Africa/Lagos · WAT (UTC+1)" }],
    dateFormat: "DD/MM/YYYY",
    numberFormat: "1,234.56",
    invoiceNumberFormat: "INV-{YYYY}-{SEQ:5}",
    paymentMethods: PAYMENTS_STANDARD,
    fiscalYearStartMonth: 1,
  },
  {
    code: "KE",
    nameKey: "country.KE",
    currency: "KES",
    locale: "en-KE",
    taxLabelKey: "tax.vat",
    taxRates: [
      { name: "VAT 16%", rateBp: 1600, isDefault: true },
      { name: "Zero-rated", rateBp: 0 },
    ],
    timezones: [{ id: "Africa/Nairobi", label: "Africa/Nairobi · EAT (UTC+3)" }],
    dateFormat: "DD/MM/YYYY",
    numberFormat: "1,234.56",
    invoiceNumberFormat: "INV-{YYYY}-{SEQ:5}",
    paymentMethods: PAYMENTS_STANDARD,
    fiscalYearStartMonth: 7,
  },
];

export const DEFAULT_COUNTRY = "AE";

export function findCountry(code: string | null | undefined): Country {
  const wanted = (code ?? "").trim().toUpperCase();
  return COUNTRIES.find((entry) => entry.code === wanted) ?? COUNTRIES.find((entry) => entry.code === DEFAULT_COUNTRY)!;
}

export function isSupportedCountry(code: string): boolean {
  return COUNTRIES.some((entry) => entry.code === code.trim().toUpperCase());
}

export function currencyForCountry(code: string): string {
  return findCountry(code).currency;
}

export function currencyDecimals(currency: string): number {
  return CURRENCY_EXPONENTS[currency.toUpperCase()] ?? 2;
}

export function taxLabelKeyForCountry(code: string): string {
  return findCountry(code).taxLabelKey;
}

/** The country's own payment-method set; a business can edit it later. */
export function paymentMethodsForCountry(code: string): readonly { id: string; labelKey: string }[] {
  return findCountry(code).paymentMethods;
}

export function timezonesForCountry(code: string): readonly { id: string; label: string }[] {
  return findCountry(code).timezones;
}

export function dateFormatForCountry(code: string): string {
  return findCountry(code).dateFormat;
}

export function numberFormatForCountry(code: string): string {
  return findCountry(code).numberFormat;
}
