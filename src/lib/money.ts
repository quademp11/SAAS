export const CURRENCY = {
  code: "AED",
  locale: "en-AE",
  exponent: 2,
} as const;

const formatter = new Intl.NumberFormat(CURRENCY.locale, {
  style: "currency",
  currency: CURRENCY.code,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const wholeFormatter = new Intl.NumberFormat(CURRENCY.locale, {
  style: "currency",
  currency: CURRENCY.code,
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const compactFormatter = new Intl.NumberFormat(CURRENCY.locale, {
  style: "currency",
  currency: CURRENCY.code,
  notation: "compact",
  maximumFractionDigits: 1,
});

/** Format integer minor units (fils) as money. Never pass a float. */
export function money(minor: number, options?: { compact?: boolean; hideSymbol?: boolean; whole?: boolean }) {
  const value = minor / 100;
  if (options?.compact) return compactFormatter.format(value);
  if (options?.whole) return wholeFormatter.format(value);
  const formatted = formatter.format(value);
  return options?.hideSymbol ? formatted.replace("AED", "").trim() : formatted;
}

export function toMinor(major: number) {
  return Math.round(major * 100);
}

export function percent(value: number, digits = 0) {
  return new Intl.NumberFormat("en", {
    style: "percent",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

export function qty(value: number) {
  return new Intl.NumberFormat("en-AE", { maximumFractionDigits: 2 }).format(value);
}

/** Line tax in minor units, half-up, on the discounted base. */
export function lineTax(baseMinor: number, rateBp: number) {
  return Math.round((baseMinor * rateBp) / 10_000);
}
