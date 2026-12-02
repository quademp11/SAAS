import { describe, expect, test } from "bun:test";
import {
  allocateDiscount,
  discountAmount,
  formatMoney,
  lineBase,
  lineTotals,
  parseMoney,
  roundHalfUp,
  taxExclusive,
  taxInclusive,
} from "../src/domain/money";

describe("parsing", () => {
  test("two-decimal currency", () => {
    expect(parseMoney("1,234.50", "USD")).toBe(123450n);
    expect(parseMoney("0.05", "USD")).toBe(5n);
    expect(parseMoney("1 234.5", "USD")).toBe(123450n);
  });

  test("zero-decimal currency", () => {
    expect(parseMoney("1,234", "JPY")).toBe(1234n);
    expect(parseMoney("1234.5", "JPY")).toBe(1235n);
  });

  test("three-decimal currency", () => {
    expect(parseMoney("1,234.567", "KWD")).toBe(1234567n);
    expect(parseMoney("0.001", "KWD")).toBe(1n);
  });

  test("rounds excess decimals half-up, away from zero", () => {
    expect(parseMoney("1234.5678", "USD")).toBe(123457n);
    expect(parseMoney("1234.5649", "USD")).toBe(123456n);
    expect(parseMoney("-1.005", "USD")).toBe(-101n);
    expect(parseMoney("-1.004", "USD")).toBe(-100n);
  });

  test("rejects nonsense", () => {
    expect(() => parseMoney("12.3.4", "USD")).toThrow();
    expect(() => parseMoney("abc", "USD")).toThrow();
    expect(() => parseMoney("1.00", "XXX")).toThrow();
  });
});

describe("formatting", () => {
  test("keeps the currency exponent and groups thousands", () => {
    expect(formatMoney(123450n, "USD")).toBe("1,234.50");
    expect(formatMoney(5n, "USD")).toBe("0.05");
    expect(formatMoney(1234n, "JPY")).toBe("1,234");
    expect(formatMoney(1234567n, "KWD")).toBe("1,234.567");
    expect(formatMoney(-123450n, "USD")).toBe("-1,234.50");
  });

  test("round-trips through parse", () => {
    for (const [currency, value] of [
      ["USD", "8,420.00"],
      ["JPY", "8,420"],
      ["KWD", "8,420.125"],
    ] as const) {
      const minor = parseMoney(value, currency);
      expect(parseMoney(formatMoney(minor, currency), currency)).toBe(minor);
    }
  });
});

describe("rounding", () => {
  test("half-up on positive and negative values", () => {
    expect(roundHalfUp(5n, 2n)).toBe(3n);
    expect(roundHalfUp(4n, 2n)).toBe(2n);
    expect(roundHalfUp(-5n, 2n)).toBe(-3n);
    expect(roundHalfUp(-4n, 2n)).toBe(-2n);
  });
});

describe("quantity and line base", () => {
  test("fractional quantity is exact to a thousandth", () => {
    expect(lineBase("2.5", 999n)).toBe(2498n); // 2497.5 rounds up
    expect(lineBase("12", 1250n)).toBe(15000n);
    expect(lineBase("0.333", 1000n)).toBe(333n);
  });

  test("rejects more than three decimals", () => {
    expect(() => lineBase("1.2345", 100n)).toThrow();
  });
});

describe("discount allocation", () => {
  test("never loses or invents a minor unit", () => {
    const exact = allocateDiscount(100n, [600n, 300n, 100n]);
    expect(exact).toEqual([60n, 30n, 10n]);

    const uneven = allocateDiscount(10n, [4n, 4n, 4n]);
    expect(uneven).toEqual([4n, 3n, 3n]);
    expect(uneven.reduce((sum, part) => sum + part, 0n)).toBe(10n);
  });

  test("handles a one-cent discount across two lines deterministically", () => {
    expect(allocateDiscount(1n, [1n, 1n])).toEqual([1n, 0n]);
  });

  test("respects weights and rejects impossible input", () => {
    const parts = allocateDiscount(1000n, [600n, 400n]);
    expect(parts).toEqual([600n, 400n]);
    expect(() => allocateDiscount(10n, [0n, 0n])).toThrow();
    expect(() => allocateDiscount(101n, [50n, 50n])).toThrow();
  });

  test("percentage discount rounds half-up", () => {
    expect(discountAmount(1000n, 500)).toBe(50n);
    expect(discountAmount(999n, 500)).toBe(50n); // 49.95
    expect(() => discountAmount(1000n, 10_001)).toThrow();
  });
});

describe("tax", () => {
  test("exclusive adds tax on the net", () => {
    expect(taxExclusive(10000n, 500)).toBe(500n);
    expect(taxExclusive(1n, 500)).toBe(0n);
  });

  test("inclusive extracts tax and always sums back to the gross", () => {
    for (const rateBp of [0, 500, 750, 1500, 2000]) {
      for (let base = 1n; base <= 500n; base += 1n) {
        const gross = base + taxExclusive(base, rateBp);
        const tax = taxInclusive(gross, rateBp);
        expect(gross - tax).toBe(base);
        expect(tax + (gross - tax)).toBe(gross);
      }
    }
  });
});

describe("line totals", () => {
  test("exclusive tax on a discounted line", () => {
    const totals = lineTotals({ quantity: "2", unitPriceMinor: 4200n, discountBp: 500, taxRateBp: 500 });
    expect(totals.baseMinor).toBe(8400n);
    expect(totals.discountMinor).toBe(420n);
    expect(totals.netMinor).toBe(7980n);
    expect(totals.taxMinor).toBe(399n);
    expect(totals.totalMinor).toBe(8379n);
  });

  test("inclusive price keeps the gross unchanged", () => {
    const totals = lineTotals({
      quantity: "1",
      unitPriceMinor: 10500n,
      taxRateBp: 500,
      taxInclusivePrice: true,
    });
    expect(totals.netMinor).toBe(10000n);
    expect(totals.taxMinor).toBe(500n);
    expect(totals.totalMinor).toBe(10500n);
  });

  test("sum of line totals equals the document total", () => {
    const lines = [
      { quantity: "3", unitPriceMinor: 1250n, taxRateBp: 500 },
      { quantity: "1.5", unitPriceMinor: 999n, taxRateBp: 500, discountBp: 1000 },
      { quantity: "7", unitPriceMinor: 40n, taxRateBp: 0 },
    ];
    const totals = lines.map((line) => lineTotals(line));
    // 3750 + 188 tax; 1499 - 150 discount + 67 tax; 280 with no tax.
    expect(totals[0]!.totalMinor).toBe(3938n);
    expect(totals[1]!.totalMinor).toBe(1416n);
    expect(totals[2]!.totalMinor).toBe(280n);
    const documentTotal = totals.reduce((sum, line) => sum + line.totalMinor, 0n);
    expect(documentTotal).toBe(5634n);
  });
});
