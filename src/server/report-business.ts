/**
 * The business facts every report reads first: its name, currency, time zone
 * and (from the next step) its fiscal year start. Reports never take these
 * from a request body.
 */

import { localDateIn } from "@/domain/report-period";
import type { Tx } from "./db";
import { NotFoundError } from "./errors";

export type ReportBusiness = {
  name: string;
  currency: string;
  timezone: string;
};

export async function reportBusiness(tx: Tx, businessId: string): Promise<ReportBusiness> {
  const rows = await tx.query<{ name: string; currency: string; timezone: string }>(
    `select name, currency, timezone from businesses where id = $1`,
    [businessId],
  );
  const row = rows[0];
  if (!row) throw new NotFoundError("Business not found");
  return {
    name: String(row.name),
    currency: String(row.currency).trim(),
    timezone: String(row.timezone),
  };
}

/** Today's calendar date for the business, at the given instant. */
export async function businessToday(tx: Tx, businessId: string, now = new Date()): Promise<string> {
  const business = await reportBusiness(tx, businessId);
  return localDateIn(business.timezone, now);
}
