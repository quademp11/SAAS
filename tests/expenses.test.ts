import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { tmpdir } from "node:os";
import path from "node:path";
import * as XLSX from "xlsx";
import { accountStatement, createTransfer, listMoneyAccounts, recordAccountOpeningBalance } from "../src/server/accounts";
import { assertAccounting, reconcileAccounting } from "../src/server/accounting-reconciliation";
import { withTenant } from "../src/server/db";
import { NotFoundError } from "../src/server/errors";
import { localDiskStorage, readAttachment, saveAttachment } from "../src/server/expense-attachments";
import {
  approveExpense,
  createExpense,
  createExpenseCategory,
  listExpenseCategories,
  listExpenses,
  reverseExpense,
  updateExpenseSettings,
  type ExpenseDetail,
} from "../src/server/expenses";
import { createTemplate, nextOccurrence, runDueTemplates, listTemplates } from "../src/server/expense-recurring";
import { reconcileBusiness } from "../src/server/reconciliation";
import { can } from "../src/server/rbac";
import { expenseListPdf, expenseListXlsx, accountStatementPdf, accountStatementXlsx } from "../src/server/money-export";
import { freshDatabase } from "./support/db";
import { accountByCode, accountsFor, ownerWithBusiness } from "./support/fixtures";

/**
 * Expenses and money accounts, end to end: an opening balance, an expense with
 * a recoverable tax and an attachment, a transfer, a recurring run twice, a
 * reversal, an approval above a limit, and the reconciliations that must agree
 * after all of it.
 */

setDefaultTimeout(180_000);

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00]);

async function setup(name: string) {
  const { db } = await freshDatabase();
  const owner = await ownerWithBusiness(db, name);
  const accounts = await accountsFor(db, owner.ctx);
  const categories = await listExpenseCategories(db, owner.ctx);
  return {
    db,
    ctx: owner.ctx,
    businessId: owner.businessId,
    cash: accountByCode(accounts, "1000"),
    bank: accountByCode(accounts, "1010"),
    wallet: accountByCode(accounts, "1020"),
    general: categories[0]!,
  };
}

describe("expenses and money accounts", () => {
  test("every document posts a balanced entry, and the reconciliations agree", async () => {
    const { db, ctx, businessId, cash, bank, wallet, general } = await setup("Expense Co");
    const storage = localDiskStorage(path.join(tmpdir(), `saas-attachments-${Date.now()}-${Math.random()}`));

    // A wallet account exists on day one.
    const money = await listMoneyAccounts(db, ctx);
    expect(money.map((account) => account.code)).toEqual(["1000", "1010", "1020"]);
    expect(money.every((account) => account.balanceMinor === "0")).toBe(true);

    // Opening balance: 1,000.00 in cash.
    await recordAccountOpeningBalance(db, ctx, cash, { amountMinor: 100000n, asOfDate: "2026-01-02" });

    // Expense: 105.00 paid in cash, 5% recoverable tax -> net 100.00, tax 5.00.
    const expense = await createExpense(db, ctx, {
      categoryId: general.id,
      amountMinor: 10500n,
      taxRateBp: 500,
      spentOn: "2026-02-01",
      payee: "Landlord",
      description: "February rent",
      reference: "RENT-02",
      accountId: cash,
    });
    expect(expense.status).toBe("posted");
    expect(expense.taxMinor).toBe("500");
    expect(expense.netMinor).toBe("10000");
    expect(expense.amountLabel).toBe("105.00");
    expect(expense.journalEntryId).not.toBeNull();

    // Attachment: the file type comes from the bytes, the name is sanitised,
    // and the file on disk has a random key.
    const attachment = await saveAttachment(
      db,
      ctx,
      expense.id,
      { filename: "../../receipt.png", bytes: PNG },
      storage,
    );
    expect(attachment.filename).toBe("receipt.png");
    expect(attachment.contentType).toBe("image/png");
    const readBack = await readAttachment(db, ctx, expense.id, attachment.id, storage);
    expect(Buffer.from(readBack.bytes).equals(Buffer.from(PNG))).toBe(true);
    const stored = await withTenant(db, ctx, (tx) =>
      tx.query<{ storage_key: string; filename: string }>(
        `select storage_key, filename from expense_attachments where business_id = $1 and id = $2`,
        [businessId, attachment.id],
      ),
    );
    expect(stored[0]!.storage_key).toMatch(/^[a-f0-9-]{36}\.png$/);
    expect(stored[0]!.filename).toBe("receipt.png");
    expect(stored[0]!.storage_key).not.toContain("receipt");

    // A second business cannot read that attachment or that expense.
    const other = await ownerWithBusiness(db, "Other Co");
    await expect(readAttachment(db, other.ctx, expense.id, attachment.id, storage)).rejects.toBeInstanceOf(NotFoundError);
    await expect(accountStatement(db, other.ctx, cash)).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      withTenant(db, other.ctx, (tx) =>
        tx.query(`select id from expenses where business_id = $1 and id = $2`, [other.businessId, expense.id]),
      ),
    ).resolves.toEqual([]);
    expect((await listExpenses(db, other.ctx)).expenses).toEqual([]);

    // A transfer moves 20.00 from cash to bank and nets to zero across accounts.
    const transfer = await createTransfer(db, ctx, {
      fromAccountId: cash,
      toAccountId: bank,
      amountMinor: 2000n,
      transferredOn: "2026-02-10",
      reference: "Till to bank",
    });
    expect(transfer.journalEntryId).toBeTruthy();

    // A monthly recurring expense of 300.00 from March, run twice for March.
    const template = await createTemplate(db, ctx, {
      categoryId: general.id,
      amountMinor: 30000n,
      frequency: "monthly",
      startsOn: "2026-03-01",
      payee: "Storage unit",
      accountId: bank,
    });
    expect(template.nextRunOn).toBe("2026-03-01");
    expect(nextOccurrence("2026-01-31", "monthly")).toBe("2026-02-28");
    expect(nextOccurrence("2026-02-28", "yearly")).toBe("2027-02-28");

    const firstRun = await runDueTemplates(db, businessId, "2026-03-01");
    expect(firstRun).toEqual({ created: 1, skipped: 0, failed: 0, errors: [] });
    const secondRun = await runDueTemplates(db, businessId, "2026-03-01");
    expect(secondRun.created).toBe(0);
    const thirdRun = await runDueTemplates(db, businessId, "2026-04-01");
    expect(thirdRun.created).toBe(1);

    const recurring = await withTenant(db, ctx, (tx) =>
      tx.query<{ id: string; period_key: string; spent_on: string }>(
        `select id, period_key, spent_on from expenses
          where business_id = $1 and recurring_template_id = $2 order by spent_on`,
        [businessId, template.id],
      ),
    );
    expect(recurring.map((row) => row.period_key)).toEqual(["2026-03-01", "2026-04-01"]);
    expect((await listTemplates(db, ctx))[0]!.nextRunOn).toBe("2026-05-01");
    expect((await listTemplates(db, ctx))[0]!.lastError).toBe("");

    // The first expense was wrong: a reversal posts the opposite entry.
    const reversal = await reverseExpense(db, ctx, expense.id, {
      reversedOn: "2026-04-03",
      reason: "Duplicate of the March rent",
    });
    expect(reversal.reversesExpenseId).toBe(expense.id);
    expect(reversal.journalEntryId).not.toBeNull();

    // Above a 50.00 limit an expense waits for an approver.
    await updateExpenseSettings(db, ctx, { approvalThresholdMinor: 5000n });
    const pending = await createExpense(db, ctx, {
      categoryId: general.id,
      amountMinor: 6000n,
      spentOn: "2026-04-05",
      payee: "Courier",
      accountId: cash,
    });
    expect(pending.status).toBe("pending");
    expect(pending.journalEntryId).toBeNull();
    const approved = await approveExpense(db, ctx, pending.id);
    expect(approved.status).toBe("posted");
    expect(approved.approvedByUserId).toBe(ctx.userId);
    expect(approved.journalEntryId).not.toBeNull();

    // Sales cannot record an expense; an owner can.
    expect(can("sales", "expenses.write")).toBe(false);
    expect(can("owner", "expenses.write")).toBe(true);

    // The statement's last running balance is its closing balance.
    const statement = await accountStatement(db, ctx, cash);
    expect(statement.lines.at(-1)!.balanceMinor).toBe(statement.closingMinor);
    expect(BigInt(statement.closingMinor)).toBe(
      BigInt(statement.lines.reduce((sum, line) => sum + BigInt(line.debitMinor) - BigInt(line.creditMinor), 0n).toString()),
    );

    // The expense list's totals equal the posted expense documents.
    const list = await listExpenses(db, ctx);
    expect(list.totals.pendingCount).toBe(0);
    const postedSum = list.expenses
      .filter((entry: ExpenseDetail) => entry.status === "posted")
      .reduce((sum, entry) => sum + (entry.reversesExpenseId === null ? 1n : -1n) * BigInt(entry.amountMinor), 0n);
    expect(list.totals.amountMinor).toBe(postedSum.toString());

    // Recoverable tax: 5.00 from the expense, 5.00 back from its reversal, 0 from
    // the recurring rows and the approved courier (no tax) -> net zero.
    const book = await assertAccounting(db, ctx);
    expect(book.problems).toEqual([]);
    expect(book.recoverableTaxMinor).toBe("0");
    expect(book.trialBalanceMinor).toBe("0");
    // 1,000.00 in, 105.00 out and back, 20.00 to the bank, 60.00 courier.
    expect(book.moneyAccountBalances.find((row) => row.code === "1000")!.balanceMinor).toBe(
      (100000n - 10500n + 10500n - 2000n - 6000n).toString(),
    );
    // 20.00 in from the till, then the two 300.00 monthly storage charges.
    expect(book.moneyAccountBalances.find((row) => row.code === "1010")!.balanceMinor).toBe(
      (2000n - 30000n - 30000n).toString(),
    );

    // The sales reconciliation still passes with expenses in the same journal.
    expect((await reconcileBusiness(db, ctx)).problems).toEqual([]);
    expect((await reconcileAccounting(db, ctx)).problems).toEqual([]);

    // The two exported files read back.
    const workbook = XLSX.read(await expenseListXlsx(db, ctx), { type: "buffer" });
    expect(workbook.SheetNames).toEqual(["Expenses", "By category"]);
    expect(XLSX.utils.sheet_to_csv(workbook.Sheets.Expenses!)).toContain("Landlord");
    const statementBook = XLSX.read(await accountStatementXlsx(db, ctx, cash), { type: "buffer" });
    expect(statementBook.SheetNames).toEqual(["Statement"]);
    const expensePdf = await expenseListPdf(db, ctx);
    expect(Buffer.from(expensePdf.slice(0, 5)).toString()).toBe("%PDF-");
    const statementPdf = await accountStatementPdf(db, ctx, cash);
    expect(Buffer.from(statementPdf.slice(0, 5)).toString()).toBe("%PDF-");
  });

  test("a non-recoverable tax stays inside the expense account", async () => {
    const { db, ctx, cash, general } = await setup("Tax Co");
    const expense = await createExpense(db, ctx, {
      categoryId: general.id,
      amountMinor: 10500n,
      taxRateBp: 500,
      taxRecoverable: false,
      spentOn: "2026-02-01",
      accountId: cash,
    });
    expect(expense.taxMinor).toBe("500");

    const rows = await withTenant(db, ctx, (tx) =>
      tx.query<{ code: string; debit: string }>(
        `select a.code, sum(l.debit_minor)::text as debit
           from journal_lines l join accounts a on a.business_id = l.business_id and a.id = l.account_id
          where l.business_id = $1 group by a.code having sum(l.debit_minor) > 0`,
        [ctx.businessId],
      ),
    );
    const posted = new Map(rows.map((row) => [row.code, row.debit]));
    expect(posted.get("6000")).toBe("10500");
    expect(posted.get("2100")).toBeUndefined();
    expect((await assertAccounting(db, ctx)).problems).toEqual([]);
  });

  test("a failed recurring run stays visible, keeps its due date, and is retried", async () => {
    const { db, ctx, businessId, general, cash } = await setup("Retry Co");
    const template = await createTemplate(db, ctx, {
      categoryId: general.id,
      amountMinor: 15000n,
      frequency: "monthly",
      startsOn: "2026-05-01",
      accountId: cash,
      payee: "Cleaning crew",
    });

    // Force a failure an accountant could cause: the category is archived.
    await withTenant(db, ctx, (tx) =>
      tx.query(`update expense_categories set archived = true where business_id = $1 and id = $2`, [
        ctx.businessId,
        general.id,
      ]),
    );
    const failed = await runDueTemplates(db, businessId, "2026-05-01");
    expect(failed.failed).toBe(1);
    expect(failed.created).toBe(0);
    const afterFailure = (await listTemplates(db, ctx)).find((entry) => entry.id === template.id)!;
    expect(afterFailure.lastError).toContain("archived");
    expect(afterFailure.failureCount).toBe(1);
    expect(afterFailure.nextRunOn).toBe("2026-05-01");

    await withTenant(db, ctx, (tx) =>
      tx.query(`update expense_categories set archived = false where business_id = $1 and id = $2`, [
        ctx.businessId,
        general.id,
      ]),
    );
    const retried = await runDueTemplates(db, businessId, "2026-05-01");
    expect(retried.created).toBe(1);
    const afterRetry = (await listTemplates(db, ctx)).find((entry) => entry.id === template.id)!;
    expect(afterRetry.lastError).toBe("");
    expect(afterRetry.failureCount).toBe(0);
    expect(afterRetry.nextRunOn).toBe("2026-06-01");
  });

  test("a category can be created inline and must post to an expense account", async () => {
    const { db, ctx, cash } = await setup("Category Co");
    const category = await createExpenseCategory(db, ctx, { name: "Utilities" });
    expect(category.accountCode).toBe("6000");
    await expect(
      createExpenseCategory(db, ctx, { name: "Bad idea", accountId: cash }),
    ).rejects.toThrow("expense account");
    const expense = await createExpense(db, ctx, {
      categoryId: category.id,
      amountMinor: 2500n,
      spentOn: "2026-02-01",
    });
    expect(expense.categoryName).toBe("Utilities");
    expect(expense.accountName).toBe("Cash");
    expect((await assertAccounting(db, ctx)).problems).toEqual([]);
  });
});
