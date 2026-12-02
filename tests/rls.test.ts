import { beforeAll, describe, expect, test } from "bun:test";
import { withTenant, type Db } from "../src/server/db";
import { postEntry } from "../src/server/ledger";
import type { PermissionContext } from "../src/server/rbac";
import { freshDatabase, type TestDatabase } from "./support/db";
import { accountByCode, accountsFor, ownerWithBusiness } from "./support/fixtures";

let suite: TestDatabase;
let db: Db;
let alpha: { userId: string; businessId: string; ctx: PermissionContext };
let beta: { userId: string; businessId: string; ctx: PermissionContext };
let alphaEntryId: string;

beforeAll(async () => {
  suite = await freshDatabase();
  db = suite.db;

  alpha = await ownerWithBusiness(db, "Alpha Trading");
  beta = await ownerWithBusiness(db, "Beta Logistics");

  const alphaAccounts = await accountsFor(db, alpha.ctx);
  const betaAccounts = await accountsFor(db, beta.ctx);

  const alphaEntry = await postEntry(db, alpha.ctx, {
    entryDate: "2026-11-01",
    memo: "Alpha sale",
    lines: [
      { accountId: accountByCode(alphaAccounts, "1000"), debitMinor: 500000n, creditMinor: 0n },
      { accountId: accountByCode(alphaAccounts, "4000"), debitMinor: 0n, creditMinor: 500000n },
    ],
  });
  alphaEntryId = alphaEntry.id;

  await postEntry(db, beta.ctx, {
    entryDate: "2026-11-02",
    memo: "Beta sale",
    lines: [
      { accountId: accountByCode(betaAccounts, "1000"), debitMinor: 900000n, creditMinor: 0n },
      { accountId: accountByCode(betaAccounts, "4000"), debitMinor: 0n, creditMinor: 900000n },
    ],
  });
});

describe("the app role cannot bypass RLS", () => {
  test("app_user has no bypass and tenant tables force RLS", async () => {
    const role = await db.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      `select rolsuper, rolbypassrls from pg_roles where rolname = 'app_user'`,
    );
    expect(role[0]).toEqual({ rolsuper: false, rolbypassrls: false });

    const tables = [
      "users",
      "sessions",
      "email_tokens",
      "businesses",
      "memberships",
      "audit_log",
      "accounts",
      "number_sequences",
      "journal_entries",
      "journal_lines",
    ];
    const state = await db.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `select relname, relrowsecurity, relforcerowsecurity
       from pg_class where relname = any($1::text[])`,
      [tables],
    );
    expect(state).toHaveLength(tables.length);
    for (const row of state) {
      expect({ table: row.relname, rls: row.relrowsecurity, forced: row.relforcerowsecurity }).toEqual({
        table: row.relname,
        rls: true,
        forced: true,
      });
    }
  });

  test("turning row_security off is refused", async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.query("set local row_security = off");
        await tx.query("select id from businesses");
      }),
    ).rejects.toThrow(/row-level security/i);
  });

  test("with no tenant context, tenant tables return nothing", async () => {
    await db.transaction(async (tx) => {
      const businesses = await tx.query(`select id from businesses`);
      const accounts = await tx.query(`select id from accounts`);
      const entries = await tx.query(`select id from journal_entries`);
      expect(businesses).toHaveLength(0);
      expect(accounts).toHaveLength(0);
      expect(entries).toHaveLength(0);
    });
  });
});

describe("cross-tenant reads and writes", () => {
  test("each business sees only its own rows", async () => {
    await withTenant(db, alpha.ctx, async (tx) => {
      const businesses = await tx.query<{ id: string }>(`select id from businesses`);
      expect(businesses.map((row) => row.id)).toEqual([alpha.businessId]);

      const accounts = await tx.query<{ business_id: string }>(`select business_id from accounts`);
      expect(accounts.every((row) => row.business_id === alpha.businessId)).toBe(true);
      expect(accounts).toHaveLength(9);
    });

    await withTenant(db, beta.ctx, async (tx) => {
      const businesses = await tx.query<{ id: string }>(`select id from businesses`);
      expect(businesses.map((row) => row.id)).toEqual([beta.businessId]);
    });
  });

  test("joins cannot leak another business", async () => {
    await withTenant(db, alpha.ctx, async (tx) => {
      const rows = await tx.query<{ memo: string; business_id: string }>(
        `select e.memo, e.business_id
         from journal_entries e
         join journal_lines l on l.entry_id = e.id
         join accounts a on a.id = l.account_id
         join businesses b on b.id = e.business_id`,
      );
      expect(rows.every((row) => row.business_id === alpha.businessId)).toBe(true);
      expect(rows.every((row) => row.memo === "Alpha sale")).toBe(true);
    });
  });

  test("search cannot see another business", async () => {
    await withTenant(db, alpha.ctx, async (tx) => {
      const hits = await tx.query(`select id from businesses where name ilike '%Beta%'`);
      expect(hits).toHaveLength(0);
      const lineHits = await tx.query(`select id from journal_entries where memo ilike '%Beta%'`);
      expect(lineHits).toHaveLength(0);
    });
  });

  test("writes and deletes aimed at another tenant affect zero rows", async () => {
    await withTenant(db, alpha.ctx, async (tx) => {
      const updated = await tx.query<{ id: string }>(
        `update businesses set name = 'Hijacked' where id = $1 returning id`,
        [beta.businessId],
      );
      expect(updated).toHaveLength(0);

      const deleted = await tx.query<{ id: string }>(
        `delete from accounts where business_id = $1 returning id`,
        [beta.businessId],
      );
      expect(deleted).toHaveLength(0);
    });

    // Separate transaction: the append-only block also stops us editing our own
    // entry, and that error aborts whatever transaction it happens in.
    const edited = db.transaction(async (tx) => {
      await tx.query("select set_config('app.business_id', $1, true)", [alpha.businessId]);
      await tx.query("select set_config('app.user_id', $1, true)", [alpha.userId]);
      return tx.query(`update journal_entries set memo = 'Moved' where id = $1 returning id`, [alphaEntryId]);
    });
    await expect(edited).rejects.toThrow(/append-only|permission denied/);

    await withTenant(db, beta.ctx, async (tx) => {
      const entries = await tx.query<{ memo: string }>(`select memo from journal_entries`);
      expect(entries.map((row) => row.memo)).toEqual(["Beta sale"]);
    });
  });

  test("inserting a row for another business is rejected", async () => {
    const attempt = db.transaction(async (tx) => {
      await tx.query("select set_config('app.business_id', $1, true)", [alpha.businessId]);
      await tx.query("select set_config('app.user_id', $1, true)", [alpha.userId]);
      await tx.query(
        `insert into accounts (business_id, code, name, type, normal_side)
         values ($1, '9999', 'Smuggled', 'asset', 'debit')`,
        [beta.businessId],
      );
    });
    await expect(attempt).rejects.toThrow(/row-level security/i);
  });

  test("a user cannot read another business's users", async () => {
    await withTenant(db, alpha.ctx, async (tx) => {
      const users = await tx.query<{ id: string }>(`select id from users`);
      expect(users.map((row) => row.id)).toEqual([alpha.userId]);
    });
  });

  test("audit rows are tenant-scoped too", async () => {
    await withTenant(db, alpha.ctx, async (tx) => {
      const rows = await tx.query<{ business_id: string }>(`select business_id from audit_log`);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((row) => row.business_id === alpha.businessId)).toBe(true);
    });
  });
});
