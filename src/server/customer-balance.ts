/**
 * The amount one customer owes, read from the documents inside the caller's
 * transaction. Shared by the statement and by the credit-limit check at
 * finalization, so both use the same definition of "outstanding".
 */

import type { Tx } from "./db";

export async function outstandingMinor(tx: Tx, businessId: string, customerId: string): Promise<bigint> {
  const rows = await tx.query<{ balance: string }>(
    `select (
       coalesce((select sum(i.total_minor) from invoices i
                  where i.business_id = $1 and i.customer_id = $2 and i.finalized_at is not null), 0)
       + coalesce((select sum(o.amount_minor) from customer_opening_balances o
                    where o.business_id = $1 and o.customer_id = $2), 0)
       - coalesce((select sum(case when p.reverses_payment_id is null then p.amount_minor else -p.amount_minor end)
                     from payments p where p.business_id = $1 and p.customer_id = $2), 0)
       - coalesce((select sum(cn.total_minor) from credit_notes cn
                     join invoices i on i.business_id = cn.business_id and i.id = cn.invoice_id
                    where cn.business_id = $1 and i.customer_id = $2), 0)
       - coalesce((select sum(case when w.reverses_write_off_id is null then w.amount_minor else -w.amount_minor end)
                     from customer_write_offs w where w.business_id = $1 and w.customer_id = $2), 0)
     )::text as balance`,
    [businessId, customerId],
  );
  return BigInt(rows[0]?.balance ?? "0");
}
