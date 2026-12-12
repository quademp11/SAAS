/**
 * Ledger reconciliation for sales.
 *
 * Four facts must agree after every sale, payment and credit note:
 *
 * 1. The trial balance sums to zero.
 * 2. The receivable account equals the sum of the open balances of finalized
 *    invoices (total − paid − credited).
 * 3. The tax account equals the tax on finalized invoices minus the tax on
 *    credit notes.
 * 4. The customer-credit account equals money received but not applied to an
 *    invoice, plus the part of a credit note that went to the customer.
 *
 * `assertReconciled` throws, so a test or a health check fails the build
 * instead of printing a warning nobody reads.
 */

import { withTenant, type Db } from "./db";
import type { PermissionContext } from "./rbac";

export type ReconciliationReport = {
  trialBalanceMinor: string;
  receivableMinor: string;
  openInvoiceMinor: string;
  openingBalanceMinor: string;
  writeOffMinor: string;
  unbalancedLedgerDocuments: number;
  taxPayableMinor: string;
  invoiceTaxMinor: string;
  customerCreditMinor: string;
  expectedCustomerCreditMinor: string;
  problems: string[];
};

async function balance(tx: Parameters<Parameters<Db["transaction"]>[0]>[0], businessId: string, code: string): Promise<bigint> {
  const rows = await tx.query<{ balance: string }>(
    `select coalesce(sum(l.debit_minor - l.credit_minor), 0)::text as balance
       from journal_lines l
       join accounts a on a.business_id = l.business_id and a.id = l.account_id
      where l.business_id = $1 and a.code = $2`,
    [businessId, code],
  );
  return BigInt(rows[0]?.balance ?? "0");
}

export async function reconcileBusiness(db: Db, context: PermissionContext): Promise<ReconciliationReport> {
  return withTenant(db, context, async (tx) => {
    const trialRows = await tx.query<{ debit: string; credit: string }>(
      `select coalesce(sum(debit_minor), 0)::text as debit, coalesce(sum(credit_minor), 0)::text as credit
         from journal_lines where business_id = $1`,
      [context.businessId],
    );
    const trialBalanceMinor = BigInt(trialRows[0]?.debit ?? "0") - BigInt(trialRows[0]?.credit ?? "0");

    const openRows = await tx.query<{ open: string; openings: string; write_offs: string }>(
      `select
         coalesce((select sum(greatest(i.total_minor
                        - coalesce((select sum(case when a.direction = 'apply' then a.amount_minor else -a.amount_minor end)
                                        from payment_allocations a where a.invoice_id = i.id), 0)
                        - coalesce((select sum(cn.applied_to_invoice_minor)
                                        from credit_notes cn where cn.invoice_id = i.id), 0), 0))
                    from invoices i where i.business_id = $1 and i.finalized_at is not null), 0)::text as open,
         coalesce((select sum(o.amount_minor) from customer_opening_balances o where o.business_id = $1), 0)::text as openings,
         coalesce((select sum(case when w.reverses_write_off_id is null then w.amount_minor else -w.amount_minor end)
                     from customer_write_offs w where w.business_id = $1), 0)::text as write_offs`,
      [context.businessId],
    );
    const openInvoiceMinor = BigInt(openRows[0]?.open ?? "0");
    const openingBalanceMinor = BigInt(openRows[0]?.openings ?? "0");
    const writeOffMinor = BigInt(openRows[0]?.write_offs ?? "0");

    // Every opening-balance and write-off journal entry must balance on its own.
    const unbalanced = await tx.query<{ broken: string }>(
      `select count(*)::text as broken
         from (
           select e.id
             from journal_entries e
             join journal_lines l on l.business_id = e.business_id and l.entry_id = e.id
            where e.business_id = $1
              and e.source_type in ('customer_opening_balance', 'customer_write_off', 'customer_write_off_reversal')
            group by e.id
           having sum(l.debit_minor) <> sum(l.credit_minor)
         ) broken_entries`,
      [context.businessId],
    );
    const unbalancedLedgerDocuments = Number(unbalanced[0]?.broken ?? 0);

    const taxRows = await tx.query<{ invoice_tax: string; credit_tax: string }>(
      `select
         coalesce((select sum(tax_minor) from invoices where business_id = $1 and finalized_at is not null), 0)::text as invoice_tax,
         coalesce((select sum(tax_minor) from credit_notes where business_id = $1), 0)::text as credit_tax`,
      [context.businessId],
    );
    const invoiceTaxMinor = BigInt(taxRows[0]?.invoice_tax ?? "0") - BigInt(taxRows[0]?.credit_tax ?? "0");

    // Money received but not applied: the unapplied part of each payment, minus
    // the same part when that payment is reversed, plus credit-note leftovers.
    const creditRows = await tx.query<{ received: string; from_notes: string }>(
      `select
         coalesce((
           select sum(case
                        when p.reverses_payment_id is null
                          then p.amount_minor - coalesce((select sum(a.amount_minor) from payment_allocations a
                                                            where a.payment_id = p.id and a.direction = 'apply'), 0)
                        else -(p.amount_minor - coalesce((select sum(a.amount_minor) from payment_allocations a
                                                            where a.payment_id = p.reverses_payment_id and a.direction = 'apply'), 0))
                      end)
             from payments p where p.business_id = $1
         ), 0)::text as received,
         coalesce((select sum(to_customer_credit_minor) from credit_notes where business_id = $1), 0)::text as from_notes`,
      [context.businessId],
    );
    const expectedCustomerCreditMinor = BigInt(creditRows[0]?.received ?? "0") + BigInt(creditRows[0]?.from_notes ?? "0");

    const receivableMinor = await balance(tx, context.businessId, "1100");
    const taxPayableMinor = -(await balance(tx, context.businessId, "2100"));
    const customerCreditMinor = -(await balance(tx, context.businessId, "2200"));

    const problems: string[] = [];
    if (trialBalanceMinor !== 0n) {
      problems.push(`Trial balance is ${trialBalanceMinor} minor units, not zero`);
    }
    // The receivable is what the documents still say is owed: open invoices,
    // plus debt brought over from a notebook, minus bad debt written off.
    const expectedReceivable = openInvoiceMinor + openingBalanceMinor - writeOffMinor;
    if (receivableMinor !== expectedReceivable) {
      problems.push(
        `Receivable ${receivableMinor} does not equal the open invoices, opening balances and write-offs (${expectedReceivable})`,
      );
    }
    if (unbalancedLedgerDocuments > 0) {
      problems.push(`${unbalancedLedgerDocuments} opening-balance or write-off entr(ies) do not balance`);
    }
    if (taxPayableMinor !== invoiceTaxMinor) {
      problems.push(`Tax payable ${taxPayableMinor} does not equal the tax on documents ${invoiceTaxMinor}`);
    }
    if (customerCreditMinor !== expectedCustomerCreditMinor) {
      problems.push(
        `Customer credits ${customerCreditMinor} do not equal the unapplied money ${expectedCustomerCreditMinor}`,
      );
    }

    return {
      trialBalanceMinor: trialBalanceMinor.toString(),
      receivableMinor: receivableMinor.toString(),
      openInvoiceMinor: openInvoiceMinor.toString(),
      openingBalanceMinor: openingBalanceMinor.toString(),
      writeOffMinor: writeOffMinor.toString(),
      unbalancedLedgerDocuments,
      taxPayableMinor: taxPayableMinor.toString(),
      invoiceTaxMinor: invoiceTaxMinor.toString(),
      customerCreditMinor: customerCreditMinor.toString(),
      expectedCustomerCreditMinor: expectedCustomerCreditMinor.toString(),
      problems,
    };
  });
}

/** Throws on the first inconsistency, with every problem named. */
export async function assertReconciled(db: Db, context: PermissionContext): Promise<ReconciliationReport> {
  const report = await reconcileBusiness(db, context);
  if (report.problems.length > 0) {
    throw new Error(`Sales ledger does not reconcile: ${report.problems.join("; ")}`);
  }
  return report;
}
