import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { withTenant } from "../src/server/db";
import { freshDatabase } from "./support/db";
import { ownerWithBusiness } from "./support/fixtures";

/**
 * Migration 0013 must also reach businesses that already existed when it ran.
 * This test reproduces that: it takes a business with the current chart, puts it
 * back the way it was before 0013 (no 6400, no bad-debt link), applies only the
 * backfill part of the migration, and checks the result — twice, for idempotency.
 */

setDefaultTimeout(60_000);

async function migrationBackfill(): Promise<string> {
  const sql = await readFile(path.join(process.cwd(), "db", "migrations", "0013_customer_ledger.sql"), "utf8");
  const start = sql.indexOf("-- Every business gets a bad-debt account");
  const end = sql.indexOf("create table if not exists customer_opening_balances");
  if (start < 0 || end <= start) throw new Error("cannot find the 6400 backfill block in migration 0013");
  return sql.slice(start, end);
}

/** PGlite refuses two commands in one prepared statement; run each one alone. */
async function runStatements(run: (sql: string) => Promise<unknown>, block: string): Promise<void> {
  const statements = block
    .split(/;\s*(?:\n|$)/)
    .map((statement) => statement.trim())
    .filter(Boolean);
  for (const statement of statements) await run(statement);
}

describe("migration 0013 for a business that existed before it", () => {
  test("adds 6400 Bad debts and links it, without a duplicate on a second run", async () => {
    const { db, platform } = await freshDatabase();
    const owner = await ownerWithBusiness(db, "Older Books Ltd");

    const chart = await withTenant(db, owner.ctx, (tx) =>
      tx.query<{ code: string; name: string; type: string; normal_side: string }>(
        `select code, name, type, normal_side from accounts where business_id = $1 order by code`,
        [owner.businessId],
      ),
    );

    // The full default chart, in the order an accountant reads it.
    expect(chart).toEqual([
      { code: "1000", name: "Cash", type: "asset", normal_side: "debit" },
      { code: "1010", name: "Bank", type: "asset", normal_side: "debit" },
      { code: "1020", name: "Wallet", type: "asset", normal_side: "debit" },
      { code: "1100", name: "Accounts receivable", type: "asset", normal_side: "debit" },
      { code: "1200", name: "Inventory", type: "asset", normal_side: "debit" },
      { code: "2000", name: "Accounts payable", type: "liability", normal_side: "credit" },
      { code: "2100", name: "Tax payable", type: "liability", normal_side: "credit" },
      { code: "2200", name: "Customer credits", type: "liability", normal_side: "credit" },
      { code: "3000", name: "Opening balance equity", type: "equity", normal_side: "credit" },
      { code: "4000", name: "Sales revenue", type: "revenue", normal_side: "credit" },
      { code: "5000", name: "Cost of goods sold", type: "expense", normal_side: "debit" },
      { code: "6000", name: "Operating expenses", type: "expense", normal_side: "debit" },
      { code: "6400", name: "Bad debts", type: "expense", normal_side: "debit" },
    ]);

    const linked = await withTenant(db, owner.ctx, (tx) =>
      tx.query<{ code: string | null }>(
        `select a.code from businesses b left join accounts a on a.business_id = b.id and a.id = b.bad_debt_account_id
          where b.id = $1`,
        [owner.businessId],
      ),
    );
    expect(linked[0]?.code).toBe("6400");

    // Put the business back to its pre-0013 shape: the account is gone and the
    // business does not point at one.
    await platform.query(`update businesses set bad_debt_account_id = null where id = $1`, [owner.businessId]);
    await platform.query(`delete from accounts where business_id = $1 and code = '6400'`, [owner.businessId]);
    const before = await withTenant(db, owner.ctx, (tx) =>
      tx.query<{ count: string }>(`select count(*)::text from accounts where business_id = $1`, [owner.businessId]),
    );
    expect(before[0]!.count).toBe("12");

    const backfill = await migrationBackfill();
    await runStatements((sql) => platform.query(sql), backfill);

    const after = await withTenant(db, owner.ctx, (tx) =>
      tx.query<{ code: string; name: string }>(
        `select code, name from accounts where business_id = $1 and code = '6400'`,
        [owner.businessId],
      ),
    );
    expect(after).toEqual([{ code: "6400", name: "Bad debts" }]);

    const relinked = await withTenant(db, owner.ctx, (tx) =>
      tx.query<{ code: string | null }>(
        `select a.code from businesses b left join accounts a on a.business_id = b.id and a.id = b.bad_debt_account_id
          where b.id = $1`,
        [owner.businessId],
      ),
    );
    expect(relinked[0]?.code).toBe("6400");

    // A second run changes nothing.
    await runStatements((sql) => platform.query(sql), backfill);
    const twice = await withTenant(db, owner.ctx, (tx) =>
      tx.query<{ count: string }>(
        `select count(*)::text from accounts where business_id = $1 and code = '6400'`,
        [owner.businessId],
      ),
    );
    expect(twice[0]!.count).toBe("1");
  });
});
