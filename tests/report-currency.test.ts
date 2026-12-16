import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { exponentFor, formatMoney, parseMoney } from "../src/domain/money";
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
});
