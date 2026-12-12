/**
 * Money is integer minor units plus a currency. No floats, no `number` for
 * amounts, no locale-dependent parsing. This is the only place tax and
 * discount arithmetic lives; the UI preview and the server both call it.
 */

export type CurrencyExponent = 0 | 2 | 3;

export const CURRENCY_EXPONENTS: Readonly<Record<string, CurrencyExponent>> = {
  // 0 decimals
  JPY: 0,
  KRW: 0,
  VND: 0,
  CLP: 0,
  ISK: 0,
  XOF: 0,
  // 2 decimals
  USD: 2,
  EUR: 2,
  GBP: 2,
  AED: 2,
  SAR: 2,
  PKR: 2,
  INR: 2,
  // 3 decimals
  KWD: 3,
  BHD: 3,
  OMR: 3,
  JOD: 3,
  TND: 3,
  LYD: 3,
};

export function exponentFor(currency: string): CurrencyExponent {
  const exponent = CURRENCY_EXPONENTS[currency.toUpperCase()];
  if (exponent === undefined) {
    throw new Error(`Unsupported currency: ${currency}`);
  }
  return exponent;
}

function pow10(exponent: number): bigint {
  return 10n ** BigInt(exponent);
}

/** Half-up, away from zero. `denominator` must be positive. */
export function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new Error("denominator must be positive");
  if (numerator >= 0n) return (numerator + denominator / 2n) / denominator;
  return -((-numerator + denominator / 2n) / denominator);
}

/**
 * Parse a human amount into minor units. Accepts thousands separators and
 * rounds excess decimals half-up. "1,234.5678" USD -> 123457n.
 */
export function parseMoney(input: string, currency: string): bigint {
  const exponent = exponentFor(currency);
  const cleaned = input.trim().replace(/[\s,_']/g, "");
  if (!/^[+-]?\d*(\.\d*)?$/.test(cleaned) || cleaned === "" || cleaned === ".") {
    throw new Error(`Invalid amount: ${input}`);
  }

  const negative = cleaned.startsWith("-");
  const unsigned = cleaned.replace(/^[+-]/, "");
  const [wholePart = "", fractionPart = ""] = unsigned.split(".");
  if (wholePart === "" && fractionPart === "") throw new Error(`Invalid amount: ${input}`);

  const scale = pow10(exponent);
  let minor = BigInt(wholePart === "" ? "0" : wholePart) * scale;

  if (fractionPart.length <= exponent) {
    minor += BigInt(fractionPart.padEnd(exponent, "0") || "0");
  } else {
    const kept = fractionPart.slice(0, exponent);
    const nextDigit = Number(fractionPart[exponent]);
    let fractionMinor = BigInt(kept || "0");
    if (nextDigit >= 5) fractionMinor += 1n;
    minor += fractionMinor;
  }

  return negative ? -minor : minor;
}

/** Format minor units with the currency's exponent: 125050n, "USD" -> "1,250.50". */
export function formatMoney(minor: bigint, currency: string): string {
  const exponent = exponentFor(currency);
  const negative = minor < 0n;
  const digits = (negative ? -minor : minor).toString().padStart(exponent + 1, "0");

  const whole = exponent === 0 ? digits : digits.slice(0, -exponent);
  const fraction = exponent === 0 ? "" : digits.slice(-exponent);
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  return `${negative ? "-" : ""}${grouped}${fraction ? `.${fraction}` : ""}`;
}

/** Quantity for display: "2.000" reads as "2", "2.500" as "2.5". */
export function formatQuantity(value: string | number): string {
  const text = String(value).trim();
  if (!text.includes(".")) return text;
  return text.replace(/0+$/, "").replace(/\.$/, "");
}

/** Quantity as a decimal string with up to 3 places -> thousandths. */
export function parseQuantity(quantity: string): bigint {
  const cleaned = quantity.trim();
  if (!/^\d+(\.\d{1,3})?$/.test(cleaned)) throw new Error(`Invalid quantity: ${quantity}`);
  const [whole = "0", fraction = ""] = cleaned.split(".");
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, "0"));
}

/** Line base: quantity x unit price, rounded half-up to a minor unit. */
export function lineBase(quantity: string, unitPriceMinor: bigint): bigint {
  return roundHalfUp(parseQuantity(quantity) * unitPriceMinor, 1000n);
}

/** A percentage discount in basis points applied to a base amount. */
export function discountAmount(baseMinor: bigint, discountBp: number): bigint {
  if (!Number.isInteger(discountBp) || discountBp < 0 || discountBp > 10000) {
    throw new Error(`Discount must be an integer basis-point value between 0 and 10000, got ${discountBp}`);
  }
  if (baseMinor < 0n) throw new Error("Discount base cannot be negative");
  return roundHalfUp(baseMinor * BigInt(discountBp), 10000n);
}

/**
 * Split a document discount across lines by largest remainder, so the parts
 * always sum to exactly the discount. Deterministic on ties (earlier line wins).
 */
export function allocateDiscount(totalDiscountMinor: bigint, weights: bigint[]): bigint[] {
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0n);
  if (totalDiscountMinor < 0n) throw new Error("Document discount cannot be negative");
  if (totalDiscountMinor === 0n) return weights.map(() => 0n);
  if (totalWeight <= 0n) throw new Error("Cannot allocate a discount across zero-value lines");
  if (totalDiscountMinor > totalWeight) throw new Error("Document discount exceeds the discounted base");

  const base = weights.map((weight) => (totalDiscountMinor * weight) / totalWeight);
  const remainders = weights.map((weight) => (totalDiscountMinor * weight) % totalWeight);
  let left = totalDiscountMinor - base.reduce((sum, part) => sum + part, 0n);

  const order = weights
    .map((_, index) => index)
    .sort((a, b) => {
      const diff = remainders[b]! - remainders[a]!;
      return diff === 0n ? a - b : diff > 0n ? 1 : -1;
    });

  for (const index of order) {
    if (left === 0n) break;
    base[index] = base[index]! + 1n;
    left -= 1n;
  }

  return base;
}

/** Tax on a tax-exclusive base, at a rate in basis points. */
export function taxExclusive(baseMinor: bigint, rateBp: number): bigint {
  if (!Number.isInteger(rateBp) || rateBp < 0) throw new Error(`Tax rate must be non-negative basis points, got ${rateBp}`);
  return roundHalfUp(baseMinor * BigInt(rateBp), 10000n);
}

/**
 * Tax contained in a tax-inclusive gross amount. Derived from the net so that
 * net + tax always equals gross exactly, whichever way the amount was entered.
 */
export function taxInclusive(grossMinor: bigint, rateBp: number): bigint {
  if (!Number.isInteger(rateBp) || rateBp < 0) throw new Error(`Tax rate must be non-negative basis points, got ${rateBp}`);
  const net = roundHalfUp(grossMinor * 10000n, 10000n + BigInt(rateBp));
  return grossMinor - net;
}

export type LineInput = {
  quantity: string;
  unitPriceMinor: bigint;
  discountBp?: number;
  taxRateBp?: number;
  /** When true, `unitPriceMinor` already includes tax. */
  taxInclusivePrice?: boolean;
};

export type LineTotals = {
  baseMinor: bigint;
  discountMinor: bigint;
  netMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
};

/**
 * One line, one calculation. Document totals must be the sum of these stored
 * lines (plus an explicit rounding line), never a second calculation.
 */
export function lineTotals(line: LineInput): LineTotals {
  const rateBp = line.taxRateBp ?? 0;
  const inclusive = line.taxInclusivePrice ?? false;
  const grossBase = lineBase(line.quantity, line.unitPriceMinor);
  const discountMinor = discountAmount(grossBase, line.discountBp ?? 0);
  const afterDiscount = grossBase - discountMinor;

  if (inclusive) {
    const taxMinor = taxInclusive(afterDiscount, rateBp);
    return {
      baseMinor: grossBase,
      discountMinor,
      netMinor: afterDiscount - taxMinor,
      taxMinor,
      totalMinor: afterDiscount,
    };
  }

  const taxMinor = taxExclusive(afterDiscount, rateBp);
  return {
    baseMinor: grossBase,
    discountMinor,
    netMinor: afterDiscount,
    taxMinor,
    totalMinor: afterDiscount + taxMinor,
  };
}
