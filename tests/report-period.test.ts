import { describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  addDays,
  assertTimeZone,
  compareWithPrevious,
  daysBetween,
  fiscalYearBounds,
  fiscalYearToDate,
  localDateIn,
  previousPeriod,
  resolvePreset,
} from "../src/domain/report-period";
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

describe("the fiscal year start", () => {
  test("the fiscal year runs from the start month to the day before it next year", () => {
    expect(fiscalYearBounds("2026-06-15", 1)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(fiscalYearBounds("2026-06-15", 4)).toEqual({ from: "2026-04-01", to: "2027-03-31" });
    expect(fiscalYearBounds("2026-03-31", 4)).toEqual({ from: "2025-04-01", to: "2026-03-31" });
    expect(fiscalYearBounds("2026-06-15", 7)).toEqual({ from: "2025-07-01", to: "2026-06-30" });
    expect(fiscalYearBounds("2026-12-15", 12)).toEqual({ from: "2026-12-01", to: "2027-11-30" });
    expect(fiscalYearBounds("2026-11-30", 12)).toEqual({ from: "2025-12-01", to: "2026-11-30" });
  });

  test("fiscal year to date begins on the fiscal year start and ends today", () => {
    expect(fiscalYearToDate("2026-06-15", 4)).toEqual({ from: "2026-04-01", to: "2026-06-15" });
    expect(fiscalYearToDate("2026-01-01", 4)).toEqual({ from: "2025-04-01", to: "2026-01-01" });
  });

  test("a start month outside 1 to 12 is refused", () => {
    expect(() => fiscalYearBounds("2026-06-15", 0)).toThrow("Fiscal year start month");
    expect(() => fiscalYearBounds("2026-06-15", 13)).toThrow("Fiscal year start month");
    expect(() => fiscalYearBounds("2026-06-15", 1.5)).toThrow("Fiscal year start month");
  });

  test("the business profile carries the saved fiscal year start month", async () => {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Fiscal Co");
    const before = await withTenant(db, owner.ctx, (tx) => reportBusiness(tx, owner.businessId));
    expect(before.fiscalYearStartMonth).toBe(1);

    await withTenant(db, owner.ctx, (tx) =>
      tx.query(`update businesses set fiscal_year_start_month = 4 where id = $1`, [owner.businessId]),
    );
    const after = await withTenant(db, owner.ctx, (tx) => reportBusiness(tx, owner.businessId));
    expect(after.fiscalYearStartMonth).toBe(4);
  });
});

describe("date presets", () => {
  test("today is one day: the business's local today", () => {
    expect(resolvePreset({ preset: "today", today: "2026-06-15" })).toMatchObject({
      preset: "today",
      label: "Today",
      from: "2026-06-15",
      to: "2026-06-15",
    });
  });

  test("yesterday steps back one calendar day, across month and year starts", () => {
    expect(resolvePreset({ preset: "yesterday", today: "2026-06-15" })).toMatchObject({
      label: "Yesterday",
      from: "2026-06-14",
      to: "2026-06-14",
    });
    expect(resolvePreset({ preset: "yesterday", today: "2026-03-01" })).toMatchObject({
      from: "2026-02-28",
      to: "2026-02-28",
    });
    expect(resolvePreset({ preset: "yesterday", today: "2027-01-01" })).toMatchObject({
      from: "2026-12-31",
      to: "2026-12-31",
    });
  });

  test("this week runs Monday to Sunday and can cross a month or year end", () => {
    // 15 June 2026 is a Monday; 17 June is a Wednesday; 21 June is a Sunday.
    for (const today of ["2026-06-15", "2026-06-17", "2026-06-21"]) {
      expect(resolvePreset({ preset: "this_week", today })).toMatchObject({
        label: "This week",
        from: "2026-06-15",
        to: "2026-06-21",
      });
    }
    // Tuesday 30 June 2026: the week ends in July.
    expect(resolvePreset({ preset: "this_week", today: "2026-06-30" })).toMatchObject({
      from: "2026-06-29",
      to: "2026-07-05",
    });
    // Thursday 31 December 2026 is in the last week of the old year.
    expect(resolvePreset({ preset: "this_week", today: "2026-12-31" })).toMatchObject({
      from: "2026-12-28",
      to: "2027-01-03",
    });
  });

  test("this month is the first to the last day of the current month", () => {
    expect(resolvePreset({ preset: "this_month", today: "2026-06-15" })).toMatchObject({
      label: "This month",
      from: "2026-06-01",
      to: "2026-06-30",
    });
    expect(resolvePreset({ preset: "this_month", today: "2026-02-10" })).toMatchObject({
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(resolvePreset({ preset: "this_month", today: "2024-02-29" })).toMatchObject({
      from: "2024-02-01",
      to: "2024-02-29",
    });
    expect(resolvePreset({ preset: "this_month", today: "2026-12-31" })).toMatchObject({
      from: "2026-12-01",
      to: "2026-12-31",
    });
  });

  test("last month is the whole previous month, across a year start", () => {
    expect(resolvePreset({ preset: "last_month", today: "2026-06-15" })).toMatchObject({
      label: "Last month",
      from: "2026-05-01",
      to: "2026-05-31",
    });
    expect(resolvePreset({ preset: "last_month", today: "2026-01-01" })).toMatchObject({
      from: "2025-12-01",
      to: "2025-12-31",
    });
    expect(resolvePreset({ preset: "last_month", today: "2026-03-31" })).toMatchObject({
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(resolvePreset({ preset: "last_month", today: "2024-03-01" })).toMatchObject({
      from: "2024-02-01",
      to: "2024-02-29",
    });
  });

  test("this quarter is the three calendar months around today", () => {
    expect(resolvePreset({ preset: "this_quarter", today: "2026-02-15" })).toMatchObject({
      label: "This quarter",
      from: "2026-01-01",
      to: "2026-03-31",
    });
    expect(resolvePreset({ preset: "this_quarter", today: "2026-04-01" })).toMatchObject({
      from: "2026-04-01",
      to: "2026-06-30",
    });
    expect(resolvePreset({ preset: "this_quarter", today: "2026-09-30" })).toMatchObject({
      from: "2026-07-01",
      to: "2026-09-30",
    });
    expect(resolvePreset({ preset: "this_quarter", today: "2026-12-31" })).toMatchObject({
      from: "2026-10-01",
      to: "2026-12-31",
    });
  });

  test("fiscal year to date runs from the business's fiscal year start through today", () => {
    expect(resolvePreset({ preset: "fiscal_year_to_date", today: "2026-06-15", fiscalYearStartMonth: 4 })).toMatchObject({
      label: "Fiscal year to date",
      from: "2026-04-01",
      to: "2026-06-15",
    });
    expect(resolvePreset({ preset: "fiscal_year_to_date", today: "2026-02-10", fiscalYearStartMonth: 4 })).toMatchObject({
      from: "2025-04-01",
      to: "2026-02-10",
    });
    expect(resolvePreset({ preset: "fiscal_year_to_date", today: "2026-02-10", fiscalYearStartMonth: 1 })).toMatchObject({
      from: "2026-01-01",
      to: "2026-02-10",
    });
    expect(() => resolvePreset({ preset: "fiscal_year_to_date", today: "2026-02-10" })).toThrow(
      "Fiscal year start month is required",
    );
  });

  test("custom takes both dates, inclusive, and refuses a backwards or missing range", () => {
    expect(
      resolvePreset({ preset: "custom", today: "2026-06-15", from: "2026-02-01", to: "2026-02-28" }),
    ).toMatchObject({ label: "Custom", from: "2026-02-01", to: "2026-02-28" });
    // A single day is a valid range.
    expect(
      resolvePreset({ preset: "custom", today: "2026-06-15", from: "2026-02-01", to: "2026-02-01" }),
    ).toMatchObject({ from: "2026-02-01", to: "2026-02-01" });
    expect(() =>
      resolvePreset({ preset: "custom", today: "2026-06-15", from: "2026-03-01", to: "2026-02-28" }),
    ).toThrow("from date cannot be after");
    expect(() => resolvePreset({ preset: "custom", today: "2026-06-15", from: "2026-02-01" })).toThrow(
      "both a from date and a to date",
    );
    expect(() =>
      resolvePreset({ preset: "custom", today: "2026-06-15", from: "2026-02-30", to: "2026-03-01" }),
    ).toThrow("not a valid calendar date");
  });
});

describe("compare with the previous period", () => {
  test("the previous period has the same length and ends the day before", () => {
    expect(previousPeriod({ from: "2026-06-01", to: "2026-06-30" })).toEqual({ from: "2026-05-02", to: "2026-05-31" });
    expect(previousPeriod({ from: "2026-06-15", to: "2026-06-15" })).toEqual({ from: "2026-06-14", to: "2026-06-14" });
    const comparison = compareWithPrevious({ from: "2026-04-01", to: "2026-06-30" });
    expect(comparison.current).toEqual({ from: "2026-04-01", to: "2026-06-30" });
    // April to June is 91 days: December has 31, January 31, February 28, March 31.
    expect(comparison.previous).toEqual({ from: "2025-12-31", to: "2026-03-31" });
    expect(comparison.days).toBe(91);
  });

  test("the previous period crosses year starts and handles leap years", () => {
    expect(previousPeriod({ from: "2026-01-01", to: "2026-01-31" })).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    // March 2024 has 31 days; the 31 days before it include 29 leap-year days in February.
    expect(previousPeriod({ from: "2024-03-01", to: "2024-03-31" })).toEqual({ from: "2024-01-30", to: "2024-02-29" });
  });

  test("the previous period never overlaps the current one and a backwards range is refused", () => {
    const current = { from: "2026-03-01", to: "2026-03-31" };
    const previous = previousPeriod(current);
    expect(daysBetween(previous.to, current.from)).toBe(1);
    expect(daysBetween(previous.from, previous.to)).toBe(daysBetween(current.from, current.to));
    expect(() => previousPeriod({ from: "2026-03-31", to: "2026-03-01" })).toThrow("from date cannot be after");
  });
});

describe("a sale at 23:50 local time", () => {
  test("stays on the local day when UTC has already reached the next month", () => {
    const timezone = "America/New_York";
    // 30 June 2026 23:50 in New York (EDT, UTC-4) is 1 July 2026 03:50 UTC.
    const saleAt = new Date("2026-07-01T03:50:00Z");
    const saleDate = localDateIn(timezone, saleAt);
    expect(saleDate).toBe("2026-06-30");
    expect(saleAt.toISOString().slice(0, 10)).toBe("2026-07-01");

    // Five minutes later the business still reads "today" as 30 June.
    const today = localDateIn(timezone, new Date("2026-07-01T03:55:00Z"));
    expect(today).toBe("2026-06-30");
    const june = resolvePreset({ preset: "this_month", today });
    expect(june).toMatchObject({ from: "2026-06-01", to: "2026-06-30" });
    expect(daysBetween(june.from, saleDate)).toBeGreaterThanOrEqual(0);
    expect(daysBetween(saleDate, june.to)).toBeGreaterThanOrEqual(0);

    // The UTC day would fall in July and be missed by the June report.
    const july = resolvePreset({ preset: "this_month", today: "2026-07-01" });
    expect(daysBetween(july.from, saleDate)).toBeLessThan(0);
  });
});

describe("month boundaries", () => {
  test("the last day of a month and the first day of the next month are separate periods", () => {
    const endJune = resolvePreset({ preset: "this_month", today: "2026-06-30" });
    const startJuly = resolvePreset({ preset: "this_month", today: "2026-07-01" });
    expect(endJune).toMatchObject({ from: "2026-06-01", to: "2026-06-30" });
    expect(startJuly).toMatchObject({ from: "2026-07-01", to: "2026-07-31" });
    expect(daysBetween(endJune.to, startJuly.from)).toBe(1);

    // On the first of the month, yesterday and last month are both the old month.
    expect(resolvePreset({ preset: "yesterday", today: "2026-07-01" })).toMatchObject({
      from: "2026-06-30",
      to: "2026-06-30",
    });
    expect(resolvePreset({ preset: "last_month", today: "2026-07-01" })).toMatchObject({
      from: "2026-06-01",
      to: "2026-06-30",
    });
    // A custom range that ends on the last day does not leak into the next month.
    const custom = resolvePreset({ preset: "custom", today: "2026-07-01", from: "2026-06-01", to: "2026-06-30" });
    expect(daysBetween(custom.to, "2026-07-01")).toBe(1);
  });
});

describe("year boundaries", () => {
  test("presets keep December and January in their own years", () => {
    expect(resolvePreset({ preset: "this_month", today: "2026-12-31" })).toMatchObject({
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(resolvePreset({ preset: "this_month", today: "2027-01-01" })).toMatchObject({
      from: "2027-01-01",
      to: "2027-01-31",
    });
    expect(resolvePreset({ preset: "this_quarter", today: "2027-01-01" })).toMatchObject({
      from: "2027-01-01",
      to: "2027-03-31",
    });
    expect(resolvePreset({ preset: "this_quarter", today: "2026-12-31" })).toMatchObject({
      from: "2026-10-01",
      to: "2026-12-31",
    });
    expect(resolvePreset({ preset: "last_month", today: "2027-01-01" })).toMatchObject({
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(resolvePreset({ preset: "yesterday", today: "2027-01-01" })).toMatchObject({
      from: "2026-12-31",
      to: "2026-12-31",
    });
  });

  test("a fiscal year that does not start in January still keeps its own dates", () => {
    expect(resolvePreset({ preset: "fiscal_year_to_date", today: "2027-01-01", fiscalYearStartMonth: 10 })).toMatchObject({
      from: "2026-10-01",
      to: "2027-01-01",
    });
    expect(fiscalYearBounds("2027-01-01", 10)).toEqual({ from: "2026-10-01", to: "2027-09-30" });
    expect(previousPeriod({ from: "2026-12-01", to: "2026-12-31" })).toEqual({ from: "2026-10-31", to: "2026-11-30" });
  });
});

describe("daylight-saving zones", () => {
  test("both ends of a 23-hour and a 25-hour local day fall on the same calendar date", () => {
    // New York springs forward on 8 March 2026: 00:30 EST is 05:30 UTC and
    // 23:30 EDT is 03:30 UTC the next day; both are 8 March locally.
    expect(localDateIn("America/New_York", new Date("2026-03-08T05:30:00Z"))).toBe("2026-03-08");
    expect(localDateIn("America/New_York", new Date("2026-03-09T03:30:00Z"))).toBe("2026-03-08");
    // New York falls back on 1 November 2026.
    expect(localDateIn("America/New_York", new Date("2026-11-01T04:30:00Z"))).toBe("2026-11-01");
    expect(localDateIn("America/New_York", new Date("2026-11-02T04:30:00Z"))).toBe("2026-11-01");
    // London switches on 29 March 2026.
    expect(localDateIn("Europe/London", new Date("2026-03-29T00:30:00Z"))).toBe("2026-03-29");
    expect(localDateIn("Europe/London", new Date("2026-03-29T22:30:00Z"))).toBe("2026-03-29");
    // Sydney leaves daylight saving on 5 April 2026.
    expect(localDateIn("Australia/Sydney", new Date("2026-04-04T13:30:00Z"))).toBe("2026-04-05");
    expect(localDateIn("Australia/Sydney", new Date("2026-04-05T13:30:00Z"))).toBe("2026-04-05");
  });

  test("period dates and day counts ignore the clock change", () => {
    expect(resolvePreset({ preset: "this_month", today: "2026-03-15" })).toMatchObject({
      from: "2026-03-01",
      to: "2026-03-31",
    });
    expect(daysBetween("2026-03-01", "2026-03-31")).toBe(30);
    expect(previousPeriod({ from: "2026-03-01", to: "2026-03-31" })).toEqual({
      from: "2026-01-29",
      to: "2026-02-28",
    });
    // Sunday 8 March 2026 sits in the Monday-to-Sunday week 2 to 8 March.
    expect(resolvePreset({ preset: "this_week", today: "2026-03-08" })).toMatchObject({
      from: "2026-03-02",
      to: "2026-03-08",
    });
  });
});
