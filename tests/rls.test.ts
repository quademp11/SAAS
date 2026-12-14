import { beforeAll, describe, expect, test , setDefaultTimeout } from "bun:test";
import { withTenant, type Db } from "../src/server/db";
import { postEntry } from "../src/server/ledger";
import type { PermissionContext } from "../src/server/rbac";
import { appRoleState, assertAppRole, freshDatabase, realPostgres, type TestDatabase } from "./support/db";
import { accountByCode, accountsFor, ownerWithBusiness } from "./support/fixtures";

// Bun applies the default timeout per test file, and a migrated PGlite database
// takes 5–9 seconds on a slow machine (the slowest measured test was 7.5s), past
// Bun’s 5s default. 30s keeps plain `bun test` reliable without hiding a hang.
setDefaultTimeout(30_000);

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
  test("the suite connection is app_user, not a superuser or the owner", async () => {
    // Runs on every database this file opens, through freshDatabase(); stated
    // here too so a regression names itself instead of surfacing as odd RLS
    // results.
    await expect(assertAppRole(db)).resolves.toBeUndefined();
    expect(await appRoleState(db)).toMatchObject({
      current_user: "app_user",
      superuser: false,
      bypassrls: false,
      owned_tables: 0,
    });
  });

  test("the guard itself refuses a privileged connection", async () => {
    const privileged = {
      query: async () => [
        {
          current_user: "saas_owner",
          session_user: "saas_owner",
          superuser: true,
          bypassrls: true,
          owned_tables: 10,
        },
      ],
    } as unknown as Db;

    await expect(assertAppRole(privileged)).rejects.toThrow(/expected app_user.*superuser.*BYPASSRLS.*owns 10/);
  });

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
      `select c.relname, c.relrowsecurity, c.relforcerowsecurity
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = current_schema() and c.relname = any($1::text[])`,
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
      // 9 foundation accounts, plus Bank (1010), Wallet (1020), Customer
      // credits (2200) and Bad debts (6400).
      expect(accounts).toHaveLength(13);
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

  test("a forged business_id on a journal line is refused", async () => {
    const attempt = db.transaction(async (tx) => {
      await tx.query("select set_config('app.business_id', $1, true)", [alpha.businessId]);
      await tx.query("select set_config('app.user_id', $1, true)", [alpha.userId]);
      await tx.query(
        `insert into journal_lines (business_id, entry_id, account_id, debit_minor, credit_minor, currency)
         values ($1, gen_random_uuid(), gen_random_uuid(), 1, 0, 'AED')`,
        [beta.businessId],
      );
    });
    // Either the RLS WITH CHECK or the composite foreign key stops it; both
    // abort the transaction, so this needs its own.
    await expect(attempt).rejects.toThrow(/row-level security|violates foreign key/i);
  });

  test("a cross-tenant delete of memberships affects zero rows", async () => {
    await withTenant(db, alpha.ctx, async (tx) => {
      const deleted = await tx.query(
        `delete from memberships where business_id = $1 returning user_id`,
        [beta.businessId],
      );
      expect(deleted).toHaveLength(0);
    });

    await withTenant(db, beta.ctx, async (tx) => {
      const members = await tx.query(`select user_id from memberships`);
      expect(members).toHaveLength(1);
    });
  });
});

/*
 * Real concurrency is impossible on PGlite (a single in-process engine), so
 * these run only when TEST_DATABASE_URL points at a real server.
 */
describe("concurrent idempotent posting (real Postgres only)", () => {
  test.skipIf(!realPostgres)("eight parallel retries of one intent post one entry", async () => {
    const { db: fresh } = await freshDatabase();
    const owner = await ownerWithBusiness(fresh, "Concurrent Trading");
    const accounts = await accountsFor(fresh, owner.ctx);

    const lines = [
      { accountId: accountByCode(accounts, "1000"), debitMinor: 125050n, creditMinor: 0n },
      { accountId: accountByCode(accounts, "4000"), debitMinor: 0n, creditMinor: 125050n },
    ];

    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        postEntry(fresh, owner.ctx, {
          entryDate: "2026-12-01",
          memo: "Card sale, retried",
          idempotencyKey: "checkout-0001",
          lines,
        }),
      ),
    );

    expect(new Set(results.map((result) => result.id)).size).toBe(1);
    expect(results.filter((result) => !result.replayed)).toHaveLength(1);

    const stored = await withTenant(fresh, owner.ctx, async (tx) =>
      tx.query<{ id: string }>(`select id from journal_entries where idempotency_key = 'checkout-0001'`),
    );
    expect(stored).toHaveLength(1);

    const sequence = await withTenant(fresh, owner.ctx, async (tx) =>
      tx.query<{ entry_no: string }>(`select entry_no::text from journal_entries`),
    );
    expect(sequence.map((row) => row.entry_no)).toEqual(["1"]);
  });

  test.skipIf(!realPostgres)("parallel distinct postings all commit and balance", async () => {
    const { db: fresh } = await freshDatabase();
    const owner = await ownerWithBusiness(fresh, "Parallel Ledger");
    const accounts = await accountsFor(fresh, owner.ctx);

    await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        postEntry(fresh, owner.ctx, {
          entryDate: "2026-12-02",
          memo: `Sale ${index}`,
          idempotencyKey: `sale-${index}`,
          lines: [
            { accountId: accountByCode(accounts, "1000"), debitMinor: 1000n, creditMinor: 0n },
            { accountId: accountByCode(accounts, "4000"), debitMinor: 0n, creditMinor: 1000n },
          ],
        }),
      ),
    );

    const rows = await withTenant(fresh, owner.ctx, async (tx) =>
      tx.query<{ total: string }>(
        `select sum(debit_minor)::text as total from journal_lines`,
      ),
    );
    expect(rows[0]?.total).toBe("10000");

    const numbers = await withTenant(fresh, owner.ctx, async (tx) =>
      tx.query<{ entry_no: string }>(`select entry_no::text from journal_entries order by entry_no::int`),
    );
    expect(numbers.map((row) => row.entry_no)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
      "10",
    ]);
  });
});
