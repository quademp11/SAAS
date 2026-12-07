import { describe, expect, test , setDefaultTimeout } from "bun:test";
import { randomUUID } from "node:crypto";
import { withTenant } from "../src/server/db";
import { ValidationError } from "../src/server/errors";
import { loadTrialBalance, postEntry } from "../src/server/ledger";
import { UnbalancedEntryError } from "../src/domain/ledger";
import { freshDatabase } from "./support/db";
import { accountByCode, accountsFor, ownerWithBusiness } from "./support/fixtures";

// Bun applies the default timeout per test file, and a migrated PGlite database
// takes 5–9 seconds on a slow machine (the slowest measured test was 7.5s), past
// Bun’s 5s default. 30s keeps plain `bun test` reliable without hiding a hang.
setDefaultTimeout(30_000);

async function setup() {
  const { db } = await freshDatabase();
  const owner = await ownerWithBusiness(db, "Gamma Studio", "USD");
  const accounts = await accountsFor(db, owner.ctx);
  return {
    db,
    owner,
    cash: accountByCode(accounts, "1000"),
    revenue: accountByCode(accounts, "4000"),
    tax: accountByCode(accounts, "2100"),
  };
}

describe("posting", () => {
  test("a balanced sale posts and the trial balance is zero-sum", async () => {
    const { db, owner, cash, revenue, tax } = await setup();

    const entry = await postEntry(db, owner.ctx, {
      entryDate: "2026-11-01",
      memo: "Invoice 1",
      lines: [
        { accountId: cash, debitMinor: 105000n, creditMinor: 0n },
        { accountId: revenue, debitMinor: 0n, creditMinor: 100000n },
        { accountId: tax, debitMinor: 0n, creditMinor: 5000n },
      ],
    });

    expect(entry.replayed).toBe(false);
    expect(entry.entryNo).toBe("1");

    const trial = await loadTrialBalance(db, owner.ctx);
    expect(trial.find((row) => row.code === "1000")?.balanceMinor).toBe("105000");
    expect(trial.find((row) => row.code === "4000")?.balanceMinor).toBe("-100000");
    expect(trial.find((row) => row.code === "2100")?.balanceMinor).toBe("-5000");
    const sum = trial.reduce((total, row) => total + BigInt(row.balanceMinor), 0n);
    expect(sum).toBe(0n);
  });

  test("an unbalanced entry never reaches the database", async () => {
    const { db, owner, cash, revenue } = await setup();
    await expect(
      postEntry(db, owner.ctx, {
        entryDate: "2026-11-01",
        lines: [
          { accountId: cash, debitMinor: 100n, creditMinor: 0n },
          { accountId: revenue, debitMinor: 0n, creditMinor: 99n },
        ],
      }),
    ).rejects.toBeInstanceOf(UnbalancedEntryError);
  });

  test("the database itself rejects an unbalanced entry at commit", async () => {
    const { db, owner, cash, revenue } = await setup();
    const entryId = randomUUID();

    const attempt = db.transaction(async (tx) => {
      await tx.query("select set_config('app.business_id', $1, true)", [owner.businessId]);
      await tx.query("select set_config('app.user_id', $1, true)", [owner.userId]);
      await tx.query(
        `insert into journal_entries (id, business_id, entry_no, entry_date, memo, source_type, posted_by)
         values ($1, $2, 900, '2026-11-04', 'bad', 'manual', $3)`,
        [entryId, owner.businessId, owner.userId],
      );
      await tx.query(
        `insert into journal_lines (business_id, entry_id, account_id, debit_minor, credit_minor, currency)
         values ($1, $2, $3, 1000, 0, 'USD')`,
        [owner.businessId, entryId, cash],
      );
      await tx.query(
        `insert into journal_lines (business_id, entry_id, account_id, debit_minor, credit_minor, currency)
         values ($1, $2, $3, 0, 999, 'USD')`,
        [owner.businessId, entryId, revenue],
      );
    });

    await expect(attempt).rejects.toThrow(/unbalanced/);

    // And the failed transaction left nothing behind.
    await withTenant(db, owner.ctx, async (tx) => {
      const rows = await tx.query(`select id from journal_entries where id = $1`, [entryId]);
      expect(rows).toHaveLength(0);
    });
  });

  test("an account from another business is rejected", async () => {
    const { db, owner, cash } = await setup();
    const other = await ownerWithBusiness(db, "Delta Works", "USD");
    const otherAccounts = await accountsFor(db, other.ctx);
    const otherCash = accountByCode(otherAccounts, "1000");

    await expect(
      postEntry(db, owner.ctx, {
        entryDate: "2026-11-01",
        lines: [
          { accountId: cash, debitMinor: 100n, creditMinor: 0n },
          { accountId: otherCash, debitMinor: 0n, creditMinor: 100n },
        ],
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("idempotency", () => {
  test("the same key returns the original entry and posts once", async () => {
    const { db, owner, cash, revenue } = await setup();
    const input = {
      entryDate: "2026-11-02",
      memo: "Webhook replay",
      idempotencyKey: "invoice-42-confirm",
      lines: [
        { accountId: cash, debitMinor: 25000n, creditMinor: 0n },
        { accountId: revenue, debitMinor: 0n, creditMinor: 25000n },
      ],
    };

    const first = await postEntry(db, owner.ctx, input);
    const second = await postEntry(db, owner.ctx, input);

    expect(second.replayed).toBe(true);
    expect(second.id).toBe(first.id);
    expect(second.entryNo).toBe(first.entryNo);

    await withTenant(db, owner.ctx, async (tx) => {
      const rows = await tx.query(`select id from journal_entries where idempotency_key = $1`, [input.idempotencyKey]);
      expect(rows).toHaveLength(1);
    });
  });

  test("different keys get distinct sequential entry numbers", async () => {
    const { db, owner, cash, revenue } = await setup();
    const make = (key: string) =>
      postEntry(db, owner.ctx, {
        entryDate: "2026-11-02",
        idempotencyKey: key,
        lines: [
          { accountId: cash, debitMinor: 100n, creditMinor: 0n },
          { accountId: revenue, debitMinor: 0n, creditMinor: 100n },
        ],
      });

    const a = await make("a");
    const b = await make("b");
    expect(a.entryNo).toBe("1");
    expect(b.entryNo).toBe("2");
  });
});

describe("append-only history", () => {
  test("posted entries and lines cannot be edited or deleted", async () => {
    const { db, owner, cash, revenue } = await setup();
    const entry = await postEntry(db, owner.ctx, {
      entryDate: "2026-11-05",
      memo: "Original",
      lines: [
        { accountId: cash, debitMinor: 700n, creditMinor: 0n },
        { accountId: revenue, debitMinor: 0n, creditMinor: 700n },
      ],
    });

    // Blocked twice over: the app role has no UPDATE/DELETE privilege, and a
    // trigger refuses the change for any role that does. Each attempt gets its
    // own transaction because a rejected statement aborts the whole transaction.
    const immutable = /append-only|permission denied/;
    const attempt = (sql: string) =>
      db.transaction(async (tx) => {
        await tx.query("select set_config('app.business_id', $1, true)", [owner.businessId]);
        await tx.query("select set_config('app.user_id', $1, true)", [owner.userId]);
        return tx.query(sql, [entry.id]);
      });

    await expect(attempt(`update journal_entries set memo = 'Changed' where id = $1`)).rejects.toThrow(immutable);
    await expect(attempt(`delete from journal_entries where id = $1`)).rejects.toThrow(immutable);
    await expect(attempt(`update journal_lines set debit_minor = 1 where entry_id = $1`)).rejects.toThrow(immutable);
    await expect(attempt(`delete from journal_lines where entry_id = $1`)).rejects.toThrow(immutable);
  });

  test("a reversing entry nets the account back to zero", async () => {
    const { db, owner, cash, revenue } = await setup();
    const forward = await postEntry(db, owner.ctx, {
      entryDate: "2026-11-06",
      memo: "Sale",
      lines: [
        { accountId: cash, debitMinor: 5000n, creditMinor: 0n },
        { accountId: revenue, debitMinor: 0n, creditMinor: 5000n },
      ],
    });

    await postEntry(db, owner.ctx, {
      entryDate: "2026-11-06",
      memo: "Reversal",
      sourceType: "reversal",
      sourceId: forward.id,
      lines: [
        { accountId: cash, debitMinor: 0n, creditMinor: 5000n },
        { accountId: revenue, debitMinor: 5000n, creditMinor: 0n },
      ],
    });

    const trial = await loadTrialBalance(db, owner.ctx);
    expect(trial.every((row) => row.balanceMinor === "0")).toBe(true);
  });
});
