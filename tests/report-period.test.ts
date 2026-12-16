import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { addDays, assertTimeZone, daysBetween, localDateIn } from "../src/domain/report-period";
import { withTenant } from "../src/server/db";
import { businessToday, reportBusiness } from "../src/server/report-business";
import { freshDatabase } from "./support/db";
import { ownerWithBusiness } from "./support/fixtures";

setDefaultTimeout(120_000);

describe("the report time zone", () => {
  test("the local date follows the business time zone, not UTC", () => {
    // 03:50 UTC on 1 July is still 23:50 on 30 June in New York (UTC-4 in summer).
    expect(localDateIn("America/New_York", new Date("2026-07-01T03:50:00Z"))).toBe("2026-06-30");
    // 20:30 UTC on 31 December is already 00:30 on 1 January in Dubai (UTC+4).
    expect(localDateIn("Asia/Dubai", new Date("2026-12-31T20:30:00Z"))).toBe("2027-01-01");
    // Half-hour offsets are honoured.
    expect(localDateIn("Asia/Kolkata", new Date("2026-06-30T18:29:59Z"))).toBe("2026-06-30");
    expect(localDateIn("Asia/Kolkata", new Date("2026-06-30T18:30:00Z"))).toBe("2026-07-01");
  });

  test("an unknown time zone is refused", () => {
    expect(() => assertTimeZone("Mars/Olympus")).toThrow("Unknown time zone");
    expect(() => localDateIn("Mars/Olympus", new Date("2026-01-01T00:00:00Z"))).toThrow("Unknown time zone");
  });

  test("calendar arithmetic steps daylight-saving days without losing one", () => {
    // US clocks spring forward on 8 March 2026; the next day is still 9 March.
    expect(addDays("2026-03-07", 1)).toBe("2026-03-08");
    expect(addDays("2026-03-08", 1)).toBe("2026-03-09");
    expect(daysBetween("2026-03-07", "2026-03-10")).toBe(3);
    // European clocks spring forward on 29 March 2026.
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
    // Leap day and year crossing.
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  test("a malformed or impossible date is refused", () => {
    expect(() => addDays("2026-02-30", 0)).toThrow("not a valid calendar date");
    expect(() => addDays("31-12-2026", 0)).toThrow("calendar date");
  });

  test("the business clock uses the saved business time zone", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Clock Co");
    const instant = new Date("2026-01-01T05:00:00Z");

    // New businesses default to Asia/Dubai (UTC+4): 09:00 on 1 January.
    expect(await withTenant(db, owner.ctx, (tx) => businessToday(tx, owner.businessId, instant))).toBe("2026-01-01");

    await withTenant(db, owner.ctx, (tx) =>
      tx.query(`update businesses set timezone = 'Pacific/Honolulu' where id = $1`, [owner.businessId]),
    );
    // Honolulu (UTC-10) is still 19:00 on 31 December.
    const business = await withTenant(db, owner.ctx, (tx) => reportBusiness(tx, owner.businessId));
    expect(business.timezone).toBe("Pacific/Honolulu");
    expect(business.currency).toBe("AED");
    expect(await withTenant(db, owner.ctx, (tx) => businessToday(tx, owner.businessId, instant))).toBe("2025-12-31");
  });
});
