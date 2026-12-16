/**
 * Mixed activity for the report scripts: opening balances, two customers'
 * worth of invoices (one overdue from the previous month), a payment, a credit
 * note on a costed product line, a service line, a customer opening balance, a
 * write-off, three expenses (recoverable tax, non-recoverable tax and no tax)
 * and a transfer.
 *
 * Everything goes through the public API routes a user's browser uses.
 */

export async function seedMixedReports(call, businessId, dates, options = {}) {
  const customerName = options.customerName ?? "Mixed Activity Customer";
  const stamp = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;

  const accounts = (await call("/accounts")).accounts;
  const cash = accounts.find((account) => account.code === "1000");
  const bank = accounts.find((account) => account.code === "1010");
  if (!cash || !bank) throw new Error("seed: cash and bank accounts are missing");

  await call(`/accounts/${cash.id}/opening-balance`, "POST", {
    amountMinor: "100000",
    asOfDate: dates.opening,
    idempotencyKey: `seed-cash-${stamp}`,
  });
  await call(`/accounts/${bank.id}/opening-balance`, "POST", {
    amountMinor: "50000",
    asOfDate: dates.opening,
    idempotencyKey: `seed-bank-${stamp}`,
  });

  const product = (
    await call("/products", "POST", {
      name: "Costed Widget",
      sku: `CW-${stamp.slice(-5)}`,
      priceMinor: 10000,
      costMinor: 6000,
    })
  ).product;
  const customer = (
    await call("/customers", "POST", {
      name: customerName,
      phone: "+1 212 555 0100",
      email: `mixed-${stamp.slice(-6)}@example.test`,
    })
  ).customer;

  const invoiceA = (
    await call("/invoices", "POST", {
      customerId: customer.id,
      issueDate: dates.invoiceA,
      dueDate: dates.dueA,
      lines: [
        {
          quantity: "2",
          unitPriceMinor: "10000",
          taxRateBp: 500,
          taxName: "VAT",
          productId: product.id,
          productName: "Costed Widget",
        },
        {
          quantity: "1",
          unitPriceMinor: "5000",
          taxRateBp: 500,
          taxName: "VAT",
          description: "Setup service",
        },
      ],
    })
  ).invoice;
  const finalizedA = await call(`/invoices/${invoiceA.id}/finalize`, "POST", {});
  const invoiceANumber = finalizedA.invoice?.number ?? (await call(`/invoices/${invoiceA.id}`)).invoice?.number;

  const invoiceB = (
    await call("/invoices", "POST", {
      customerId: customer.id,
      issueDate: dates.invoiceB,
      dueDate: dates.dueB,
      lines: [
        {
          quantity: "1",
          unitPriceMinor: "12000",
          taxRateBp: 500,
          taxName: "VAT",
          productId: product.id,
          productName: "Costed Widget",
        },
      ],
    })
  ).invoice;
  const finalizedB = await call(`/invoices/${invoiceB.id}/finalize`, "POST", {});
  const invoiceBNumber = finalizedB.invoice?.number ?? (await call(`/invoices/${invoiceB.id}`)).invoice?.number;

  const methods = (await call("/payment-methods")).methods;
  if (!methods?.[0]) throw new Error("seed: no payment method exists");
  await call("/payments", "POST", {
    methodId: methods[0].id,
    amountMinor: "5000",
    paidOn: dates.payment,
    customerId: customer.id,
    reference: "Part payment",
    allocations: [{ invoiceId: invoiceA.id, amountMinor: "5000" }],
  });

  await call("/credit-notes", "POST", {
    invoiceId: invoiceA.id,
    issueDate: dates.credit,
    reason: "Returned one unit",
    lines: [
      {
        quantity: "1",
        unitPriceMinor: "10000",
        taxRateBp: 500,
        taxName: "VAT",
        productId: product.id,
        productName: "Costed Widget",
      },
    ],
  });

  await call(`/customers/${customer.id}/opening-balance`, "POST", {
    amountMinor: "3000",
    asOfDate: dates.customerOpening,
    reason: "Notebook balance",
    idempotencyKey: `seed-customer-opening-${stamp}`,
  });
  await call(`/customers/${customer.id}/write-off`, "POST", {
    amountMinor: "500",
    writtenOffOn: dates.writeOff,
    reason: "Small uncollectable part",
    idempotencyKey: `seed-writeoff-${stamp}`,
  });

  const categories = (await call("/expense-categories")).categories;
  const general = categories[0];
  if (!general) throw new Error("seed: no expense category exists");
  const utilities = (await call("/expense-categories", "POST", { name: "Utilities" })).category;

  await call("/expenses", "POST", {
    categoryId: general.id,
    amountMinor: "5250",
    taxRateBp: 500,
    taxRecoverable: true,
    spentOn: dates.expenseRecoverable,
    payee: "Supplier A",
    accountId: cash.id,
  });
  await call("/expenses", "POST", {
    categoryId: general.id,
    amountMinor: "2100",
    taxRateBp: 500,
    taxRecoverable: false,
    spentOn: dates.expenseNonRecoverable,
    payee: "Supplier B",
    accountId: cash.id,
  });
  await call("/expenses", "POST", {
    categoryId: utilities.id,
    amountMinor: "4200",
    spentOn: dates.expenseUtilities,
    payee: "City Power",
    accountId: bank.id,
  });

  await call("/account-transfers", "POST", {
    fromAccountId: cash.id,
    toAccountId: bank.id,
    amountMinor: "10000",
    transferredOn: dates.transfer,
    reference: "Till to bank",
  });

  return {
    cash,
    bank,
    customer,
    product,
    invoiceA,
    invoiceB,
    invoiceANumber,
    invoiceBNumber,
    general,
    utilities,
  };
}
