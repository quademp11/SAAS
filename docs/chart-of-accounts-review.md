# Chart of accounts: review for the accountant

This is the chart every new business receives. The owner can add accounts later.
Nothing here has been changed for this review: it describes what the app does
today.

Each business gets these thirteen accounts in one transaction when it is created.
An older business receives any missing account through a migration.

## The accounts

| Code | Name | Type | Normal side | When the app uses it |
| --- | --- | --- | --- | --- |
| 1000 | Cash | asset | debit | Money received in cash. The Cash, Card, Mobile wallet and Easypaisa payment methods point here by default. |
| 1010 | Bank | asset | debit | Money received by bank transfer or cheque. The Bank transfer and Cheque payment methods point here by default. |
| 1020 | Wallet | asset | debit | Money held in a mobile wallet. A transfer can move money into it; it is never a customer credit. |
| 1100 | Accounts receivable | asset | debit | Debited by the total of a finalized invoice, by an opening balance and by a reversed payment. Credited by a customer payment and by a write-off. |
| 1200 | Inventory | asset | debit | Reserved for stock purchases. Nothing posts here yet. |
| 2000 | Accounts payable | liability | credit | Reserved for supplier bills. Nothing posts here yet. |
| 2100 | Tax payable | liability | credit | Credited by the tax part of a finalized invoice. Debited by the tax part of a credit note. The seller's output tax. |
| 2200 | Customer credits | liability | credit | Credited by the part of a payment not applied to an invoice, and by the part of a credit note that goes to the customer. Debited when that money is applied, or when a payment is reversed. |
| 3000 | Opening balance equity | equity | credit | The other side of an opening balance, so the entry balances. |
| 4000 | Sales revenue | revenue | credit | Credited by the net (tax-exclusive) value of a finalized invoice. Debited by the net value of a credit note. |
| 5000 | Cost of goods sold | expense | debit | Reserved for the cost of stock sold. Nothing posts here yet. |
| 6000 | Operating expenses | expense | debit | The default account for an expense category. Debited by an expense, and credited by its reversal. |
| 6400 | Bad debts | expense | debit | Debited when debt is written off, and credited when that write-off is reversed. |

## The two figures people ask about

- **Invoice posting.** Debit 1100 for the invoice total. Credit 4000 for the net
  and 2100 for the tax. A payment debits the cash or bank account, credits 1100
  for the allocated part and 2200 for the rest. A credit note does the reverse
  of the invoice, and sends any unused part to 2200.
- **Customer balance.** The statement's net balance equals the receivable
  account minus the customer credits: `1100 − 2200`. One customer's advance is
  netted into their balance on screen, so 3,445.00 receivable less a 250.00
  advance shows as 3,195.00. The automated test asserts that formula.

## Open questions for the accountant

1. **Recoverable input tax.** There is one tax account, 2100 Tax payable. A
   recoverable purchase tax would be a debit to 2100, which reduces the amount
   owed. Do you want a separate 1300 "Recoverable input tax" asset account
   instead, so output tax and input tax are not mixed in one account?
2. **Discounts given.** A discount on an invoice line reduces net revenue today;
   there is no separate discounts account. Do you want one (for example 4100
   Sales discounts) so gross sales and discounts are visible apart?
3. **Rounding.** Line tax is rounded half-up per line. There is no rounding
   account and no explicit rounding line on an invoice yet. Do you want a small
   6900 Rounding differences account?
4. **Customer deposits.** Advances sit in 2200 Customer credits, a liability.
   Is that where you want customer deposits, or do you prefer a separate
   "Customer deposits" liability account?
5. **Owner drawings.** There is no drawings account. An owner taking money out
   has no correct account today. Do you want 3100 Owner drawings (equity,
   debit)?
6. **Inventory and cost of goods sold.** Both accounts exist but nothing posts
   to them, because stock purchases are not built yet. Keep them, or remove
   them until the stock module arrives?
7. **Account codes.** Codes are fixed defaults with gaps (1000, 1010, then
   1100). Is this numbering acceptable to you, or should it follow another
   standard?
