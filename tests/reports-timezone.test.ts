import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { ownerWithBusiness } from "./support/fixtures";
import { freshDatabase } from "./support/db";
import { withTenant, type Db } from "../src/server/db";
import { runReport } from "../src/server/reports/runner";
import { salesSummaryReport } from "../src/server/reports/sales-summary";
import type { PermissionContext } from "../src/server/rbac";

setDefaultTimeout(120_000);

describe("report dates follow the business time zone, not the server", () => {
  async function setup(timezone: string): Promise<{ db: Db; ctx: PermissionContext }> {
    const { db } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Time Zone Co", "AED");
    await withTenant(db, owner.ctx, (tx) =>
      tx.query(`update businesses set timezone = $2 where id = $1`, [owner.businessId, timezone]),
    );
    return { db, ctx: owner.ctx };
  }

  test("the same instant gives different local periods for different business zones, and the same period across server zones", async () => {
    const now = new Date("2026-07-01T03:50:00Z");
    const ny = await setup("America/New_York");
    const tokyo = await setup("Asia/Tokyo");

    for (const serverZone of ["UTC", "America/Los_Angeles"]) {
      process.env.TZ = serverZone;
      const newyork = await runReport(ny.db, ny.ctx, salesSummaryReport, { preset: "this_month", now });
      const japan = await runReport(tokyo.db, tokyo.ctx, salesSummaryReport, { preset: "this_month", now });

      expect(newyork.timezone).toBe("America/New_York");
      expect(newyork.period).toMatchObject({ from: "2026-06-01", to: "2026-06-30", today: "2026-06-30" });
      expect(japan.timezone).toBe("Asia/Tokyo");
      expect(japan.period).toMatchObject({ from: "2026-07-01", to: "2026-07-31", today: "2026-07-01" });

      // The stored instant is the same; only the business zone changes the date.
      expect(newyork.generatedAt).toBe(now.toISOString());
      expect(japan.generatedAt).toBe(now.toISOString());
    }
  });
});