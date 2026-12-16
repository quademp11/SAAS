import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { exponentFor, formatMoney, parseMoney, taxExclusive, taxInclusive } from "../src/domain/money";
import { withTenant } from "../src/server/db";
import { reportBusiness } from "../src/server/report-business";
import { freshDatabase } from "./support/db";
import { ownerWithBusiness } from "./support/fixtures";

setDefaultTimeout(120_000);

async function businessCurrency(name: string, currency: string) {
  const { db } = await freshDatabase();
  const owner = await ownerWithBusiness(db, name, currency);
  return withTenant(db, owner.ctx, (tx) => reportBusiness(tx, owner.businessId));
}

describe("report money in 0-, 2- and 3-decimal currencies", () => {
  test("a 0-decimal currency (JPY) has no fractional part", async () => {
    expect(exponentFor("JPY")).toBe(0);
    expect(formatMoney(125050n, "JPY")).toBe("125,050");
    expect(formatMoney(0n, "JPY")).toBe("0");
    expect(formatMoney(5n, "JPY")).toBe("5");
    expect(formatMoney(125050n, "JPY")).not.toContain(".");
    expect(parseMoney("1,250", "JPY")).toBe(1250n);
    // An input with a fraction rounds half-up to a whole yen.
    expect(parseMoney("1,250.5", "JPY")).toBe(1251n);
    expect((await businessCurrency("Yen Co", "JPY")).currency).toBe("JPY");
  });

  test("a 2-decimal currency (AED) keeps two fractional digits", async () => {
    expect(exponentFor("AED")).toBe(2);
    expect(formatMoney(125050n, "AED")).toBe("1,250.50");
    expect(formatMoney(5n, "AED")).toBe("0.05");
    expect(formatMoney(0n, "AED")).toBe("0.00");
    expect(parseMoney("1,250.50", "AED")).toBe(125050n);
    // A third decimal rounds half-up to the minor unit.
    expect(parseMoney("1,250.505", "AED")).toBe(125051n);
    // Tax-inclusive and tax-exclusive amounts land on whole fils.
    expect(taxInclusive(10500n, 500)).toBe(500n);
    expect(taxExclusive(10000n, 500)).toBe(500n);
    expect((await businessCurrency("Dirham Co", "AED")).currency).toBe("AED");
  });

  test("a 3-decimal currency (KWD) keeps three fractional digits", async () => {
    expect(exponentFor("KWD")).toBe(3);
    expect(formatMoney(125050n, "KWD")).toBe("125.050");
    expect(formatMoney(5n, "KWD")).toBe("0.005");
    expect(formatMoney(0n, "KWD")).toBe("0.000");
    expect(parseMoney("125.050", "KWD")).toBe(125050n);
    // A fourth decimal rounds half-up to the fils.
    expect(parseMoney("125.0505", "KWD")).toBe(125051n);
    expect(formatMoney(parseMoney("125.0505", "KWD"), "KWD")).toBe("125.051");
    // 5% tax on 1.000 KWD is 0.050 KWD exactly in minor units.
    expect(taxExclusive(1000n, 500)).toBe(50n);
    expect(taxInclusive(1050n, 500)).toBe(50n);
    expect((await businessCurrency("Dinar Co", "KWD")).currency).toBe("KWD");
  });
});
