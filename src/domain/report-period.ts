/**
 * Report dates follow the business, never the server or the device.
 *
 * A calendar date in reports is a plain `YYYY-MM-DD` string. The business time
 * zone decides which calendar date an instant (like "now" or a sale at 23:50)
 * belongs to. Date arithmetic happens on the calendar string in UTC, so a
 * daylight-saving shift can never add or remove a day.
 */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export function assertCalendarDate(value: string, field = "Date"): void {
  if (!DATE_PATTERN.test(value)) {
    throw new Error(`${field} must be a calendar date (YYYY-MM-DD)`);
  }
  const time = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) {
    throw new Error(`${field} is not a valid calendar date: ${value}`);
  }
}

export function assertTimeZone(timezone: string): void {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date(0));
  } catch {
    throw new Error(`Unknown time zone: ${timezone}`);
  }
}

/** The calendar date (YYYY-MM-DD) at an instant in a time zone. */
export function localDateIn(timezone: string, instant: Date = new Date()): string {
  assertTimeZone(timezone);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) throw new Error(`Could not read the date in ${timezone}`);
  return `${year.padStart(4, "0")}-${month}-${day}`;
}

/** Calendar date arithmetic. Day steps never depend on hours or DST. */
export function addDays(date: string, days: number): string {
  assertCalendarDate(date);
  if (!Number.isInteger(days)) throw new Error("Day offset must be an integer");
  const time = Date.parse(`${date}T00:00:00Z`) + days * DAY_MS;
  return new Date(time).toISOString().slice(0, 10);
}

/** Whole calendar days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  assertCalendarDate(from, "From date");
  assertCalendarDate(to, "To date");
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** Inclusive calendar-date range. */
export type DateRange = { from: string; to: string };

function assertStartMonth(startMonth: number): void {
  if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12) {
    throw new Error(`Fiscal year start month must be 1 to 12, got ${startMonth}`);
  }
}

/**
 * The fiscal year that contains `today`. A year starts on the first day of
 * `startMonth` and ends the day before that date in the next year.
 */
export function fiscalYearBounds(today: string, startMonth: number): DateRange {
  assertCalendarDate(today, "Today");
  assertStartMonth(startMonth);
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const startYear = month >= startMonth ? year : year - 1;
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  const start = `${pad(startYear, 4)}-${pad(startMonth)}-01`;
  const nextStart = `${pad(startYear + 1, 4)}-${pad(startMonth)}-01`;
  return { from: start, to: addDays(nextStart, -1) };
}

/** From the start of the current fiscal year through `today`. */
export function fiscalYearToDate(today: string, startMonth: number): DateRange {
  const bounds = fiscalYearBounds(today, startMonth);
  return { from: bounds.from, to: today };
}

function padNumber(value: number, width = 2): string {
  return String(value).padStart(width, "0");
}

/** First and last day of a calendar month (month is 1 to 12). */
export function monthBounds(year: number, month: number): DateRange {
  if (!Number.isInteger(year) || year < 1900 || year > 9999) throw new Error(`Invalid year: ${year}`);
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new Error(`Invalid month: ${month}`);
  const from = `${padNumber(year, 4)}-${padNumber(month)}-01`;
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return { from, to: addDays(`${padNumber(nextYear, 4)}-${padNumber(nextMonth)}-01`, -1) };
}

export const REPORT_PRESETS = [
  "today",
  "yesterday",
  "this_week",
  "this_month",
  "last_month",
  "this_quarter",
  "fiscal_year_to_date",
  "custom",
] as const;

export type ReportPreset = (typeof REPORT_PRESETS)[number];

export type ResolvedPeriod = DateRange & {
  preset: ReportPreset;
  label: string;
  /** The business local date the period was resolved against. */
  today: string;
};

export type ResolvePeriodInput = {
  preset: ReportPreset;
  /** The business's local calendar date. */
  today: string;
  fiscalYearStartMonth?: number;
  /** Required when preset is "custom". */
  from?: string;
  to?: string;
};

/** Turn a preset into an inclusive calendar-date range for the business. */
export function resolvePreset(input: ResolvePeriodInput): ResolvedPeriod {
  assertCalendarDate(input.today, "Today");
  const { preset, today } = input;
  switch (preset) {
    case "today":
      return { preset, label: "Today", from: today, to: today, today };
    case "yesterday": {
      const date = addDays(today, -1);
      return { preset, label: "Yesterday", from: date, to: date, today };
    }
    case "this_week": {
      // Weeks run Monday to Sunday.
      const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
      const sinceMonday = (weekday + 6) % 7;
      const from = addDays(today, -sinceMonday);
      return { preset, label: "This week", from, to: addDays(from, 6), today };
    }
    case "this_month": {
      const bounds = monthBounds(Number(today.slice(0, 4)), Number(today.slice(5, 7)));
      return { preset, label: "This month", ...bounds, today };
    }
    case "last_month": {
      const year = Number(today.slice(0, 4));
      const month = Number(today.slice(5, 7));
      const previous = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
      return { preset, label: "Last month", ...monthBounds(previous.year, previous.month), today };
    }
    case "this_quarter": {
      const year = Number(today.slice(0, 4));
      const month = Number(today.slice(5, 7));
      const firstMonth = Math.floor((month - 1) / 3) * 3 + 1;
      return {
        preset,
        label: "This quarter",
        from: monthBounds(year, firstMonth).from,
        to: monthBounds(year, firstMonth + 2).to,
        today,
      };
    }
    case "fiscal_year_to_date": {
      if (input.fiscalYearStartMonth === undefined) {
        throw new Error("Fiscal year start month is required for fiscal year to date");
      }
      const bounds = fiscalYearToDate(today, input.fiscalYearStartMonth);
      return { preset, label: "Fiscal year to date", ...bounds, today };
    }
    case "custom": {
      if (!input.from || !input.to) {
        throw new Error("Choose both a from date and a to date for a custom period");
      }
      assertCalendarDate(input.from, "From date");
      assertCalendarDate(input.to, "To date");
      if (daysBetween(input.from, input.to) < 0) {
        throw new Error("The from date cannot be after the to date");
      }
      return { preset, label: "Custom", from: input.from, to: input.to, today };
    }
    default:
      throw new Error(`Unknown date preset: ${String(preset)}`);
  }
}

/**
 * The period to compare against: the same number of calendar days, ending the
 * day before the current period starts. It never overlaps the current period.
 */
export function previousPeriod(range: DateRange): DateRange {
  assertCalendarDate(range.from, "From date");
  assertCalendarDate(range.to, "To date");
  const days = daysBetween(range.from, range.to);
  if (days < 0) throw new Error("The from date cannot be after the to date");
  const length = days + 1;
  const to = addDays(range.from, -1);
  return { from: addDays(to, -(length - 1)), to };
}

export type PeriodComparison = {
  current: DateRange;
  previous: DateRange;
  /** Number of calendar days in each period. */
  days: number;
};

export function compareWithPrevious(range: DateRange): PeriodComparison {
  const previous = previousPeriod(range);
  return { current: { from: range.from, to: range.to }, previous, days: daysBetween(range.from, range.to) + 1 };
}
