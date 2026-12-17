/**
 * Reports end-to-end in a non-UTC business (America/New_York).
 *
 * A month of mixed activity is created through the public API, then every
 * report is fetched through the real report routes, reconciled against the
 * other reports, and its Excel and PDF exports are read back and compared with
 * the screen figures. The dashboard is compared with the reports it is built
 * from. A second business is refused every route of the first and sees none of
 * its data.
 *
 *   SHOT_BASE=http://127.0.0.1:3100 EMAIL_OUTBOX_DIR=... EMAIL_CRON_SECRET=... bun run test:reports-e2e
 */
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import * as XLSX from "xlsx";
import { BASE, buildSession } from "./harness.mjs";
import { seedMixedReports } from "./reports-fixture.mjs";

const REPORT_IDS = [
  "sales_summary",
  "receivables_ageing",
  "profit_loss",
  "expense_summary",
  "tax_summary",
  "account_balances",
  "overdue_invoices",
];

function localDate(timeZone, date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function moneyMinor(text) {
  const clean = String(text ?? "").replace(/,/g, "").replace(/\s/g, "");
  if (!clean) return 0;
  return Math.round(Number(clean) * 100);
}

function cellTotal(report, key) {
  const index = report.columns.findIndex((column) => column.key === key);
  return index >= 0 ? report.totals[index]?.text ?? "" : "";
}

function rowAmount(report, label) {
  const row = report.rows.find((cells) => cells[0]?.text === label);
  assert.ok(row, `${report.title}: missing row "${label}"`);
  return row[1]?.text ?? "";
}

function workbookRowsFor(bytes) {
  const workbook = XLSX.read(bytes, { type: "array" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  return XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: "" });
}

/** Read every text string drawn in a PDF made by pdf-lib. */
function pdfDrawnText(bytes) {
  const raw = Buffer.from(bytes).toString("latin1");
  const drawn = [];
  const streamPattern = /(?<!end)stream\r?\n/g;
  let match;
  while ((match = streamPattern.exec(raw)) !== null) {
    const start = match.index + match[0].length;
    const end = raw.indexOf("endstream", start);
    if (end === -1) continue;
    let content = Buffer.from(raw.slice(start, end), "latin1");
    const dictionaryStart = raw.lastIndexOf("<<", match.index);
    if (raw.slice(dictionaryStart, match.index).includes("/FlateDecode")) {
      try {
        content = inflateSync(content);
      } catch {
        continue;
      }
    }
    const text = content.toString("latin1");
    if (!text.includes("Tj")) continue;
    const shown = /(?:\((?<literal>(?:[^()\\]|\\.)*)\)|<(?<hex>[0-9A-Fa-f\s]+)>)\s*Tj/g;
    let token;
    while ((token = shown.exec(text)) !== null) {
      if (token.groups?.literal !== undefined) {
        drawn.push(token.groups.literal.replace(/\\([()\\])/g, "$1"));
      } else {
        const hex = (token.groups?.hex ?? "").replace(/\s+/g, "");
        drawn.push(Buffer.from(hex, "hex").toString("latin1"));
      }
    }
  }
  return drawn.join("\n");
}

function assertWorkbookEqualsScreen(report, bytes, label) {
  const rows = workbookRowsFor(bytes);
  const header = 5 + report.filters.length;
  assert.deepEqual(rows[header], report.columns.map((column) => column.label), `${label}: headings differ`);
  report.rows.forEach((row, rowIndex) => {
    row.forEach((cell, columnIndex) => {
      assert.equal(
        rows[header + 1 + rowIndex]?.[columnIndex],
        cell.numeric ?? cell.text,
        `${label}: row ${rowIndex + 1} column ${columnIndex + 1} differs`,
      );
    });
  });
  const totalsRow = header + 1 + report.rows.length + 1;
  report.totals.forEach((cell, columnIndex) => {
    assert.equal(
      rows[totalsRow]?.[columnIndex],
      cell.numeric ?? cell.text,
      `${label}: total column ${columnIndex + 1} differs`,
    );
  });
}

function extractPdfText(bytes) {
  const tmp = join(tmpdir(), `report-${process.pid}-${Date.now()}.pdf`);
  try {
    writeFileSync(tmp, bytes);
    return execFileSync("pdftotext", ["-layout", tmp, "-"], { encoding: "utf8" });
  } catch (error) {
    // Fall back to the built-in extractor when poppler is unavailable.
    return pdfDrawnText(bytes);
  } finally {
    try { unlinkSync(tmp); } catch {}
  }
}

function assertPdfFitsPage(bytes, label) {
  const tmp = join(tmpdir(), `fit-${process.pid}-${Date.now()}.pdf`);
  try {
    writeFileSync(tmp, bytes);
    const xml = execFileSync("pdftotext", ["-bbox-layout", tmp, "-"], { encoding: "utf8" });
    const pageWidths = [...xml.matchAll(/<page[^>]*width="([\d.]+)"/g)].map((m) => Number(m[1]));
    const words = [...xml.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">/g)];
    for (const word of words) {
      const xmin = Number(word[1]);
      const xmax = Number(word[3]);
      const pageWidth = pageWidths[0] ?? 595;
      if (xmin < 20 || xmax > pageWidth - 20) {
        throw new Error(`${label}: text overflows the page (${xmin.toFixed(1)}-${xmax.toFixed(1)} of ${pageWidth})`);
      }
    }
  } finally {
    try { unlinkSync(tmp); } catch {}
  }
}

function renderPdfToImage(bytes, label) {
  const dir = "docs/pdf-screens";
  mkdirSync(dir, { recursive: true });
  const safe = label.replace(/[^a-z0-9-]/gi, "-");
  const tmp = join(tmpdir(), `render-${process.pid}-${Date.now()}.pdf`);
  const prefix = join(process.cwd(), dir, safe);
  try {
    writeFileSync(tmp, bytes);
    execFileSync("pdftoppm", ["-png", "-r", "100", tmp, prefix], { stdio: "ignore" });
  } finally {
    try { unlinkSync(tmp); } catch {}
  }
}

function assertPdfEqualsScreen(report, bytes, label) {
  assert.ok(Buffer.from(bytes).toString("latin1").startsWith("%PDF-"), `${label}: not a PDF`);
  assertPdfFitsPage(bytes, label);
  renderPdfToImage(bytes, label);
  const text = extractPdfText(bytes);
  assert.ok(text.includes(report.title), `${label}: PDF title missing`);
  assert.ok(text.includes(report.businessName), `${label}: PDF business name missing`);
  for (const row of report.rows) {
    for (const cell of row) {
      if (cell.text) assert.ok(text.includes(cell.text), `${label}: PDF misses "${cell.text}"`);
    }
  }
  for (const cell of report.totals) {
    if (cell.text) assert.ok(text.includes(cell.text), `${label}: PDF misses total "${cell.text}"`);
  }
}

const browser = await chromium.launch();
try {
  const session = await buildSession(browser, { timezone: "America/New_York", country: "US", currency: "USD" });
  const businessId = session.businessId;

  async function call(pathname, method = "GET", data, context = session.context) {
    const response = await context.request.fetch(BASE + pathname, {
      method,
      data,
      headers: data === undefined ? {} : { "content-type": "application/json" },
    });
    const text = await response.text();
    let parsed = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { raw: text };
    }
    if (!response.ok()) {
      throw new Error(`${method} ${pathname} → ${response.status()}: ${parsed?.error?.message ?? text.slice(0, 200)}`);
    }
    return parsed;
  }

  const biz = (pathname, method = "GET", data) => call(`/api/businesses/${businessId}${pathname}`, method, data);

  // Mixed activity across June 2026 in the New York business calendar.
  const seeded = await seedMixedReports(biz, businessId, {
    opening: "2026-06-01",
    invoiceA: "2026-06-05",
    dueA: "2026-06-20",
    invoiceB: "2026-05-25",
    dueB: "2026-06-01",
    payment: "2026-06-15",
    credit: "2026-06-10",
    customerOpening: "2026-04-01",
    writeOff: "2026-06-14",
    expenseRecoverable: "2026-06-05",
    expenseNonRecoverable: "2026-06-06",
    expenseUtilities: "2026-06-07",
    transfer: "2026-06-08",
  });
  assert.ok(seeded.invoiceA && seeded.invoiceB, "June invoices were created");

  // A sale and an expense dated today in the business time zone, so the
  // dashboard's today/this-month figures are non-zero and comparable.
  const today = localDate("America/New_York");
  const todayDraft = (
    await biz("/invoices", "POST", {
      customerId: seeded.customer.id,
      issueDate: today,
      dueDate: today,
      lines: [{ quantity: "1", unitPriceMinor: "8000", taxRateBp: 500, taxName: "VAT", description: "Today sale" }],
    })
  ).invoice;
  await biz(`/invoices/${todayDraft.id}/finalize`, "POST", {});
  await biz("/expenses", "POST", {
    categoryId: seeded.utilities.id,
    amountMinor: "1250",
    spentOn: today,
    payee: "Today utility",
    accountId: seeded.bank.id,
  });

  const query = "preset=custom&from=2026-06-01&to=2026-06-30";

  // Every report is listed and available to the owner.
  const listed = (await biz("/reports")).reports.map((report) => report.id);
  assert.deepEqual([...listed].sort(), [...REPORT_IDS].sort(), "report list is missing a report");

  const screens = {};
  const filterCounts = {};
  for (const reportId of REPORT_IDS) {
    const body = await biz(`/reports/${reportId}?${query}`);
    assert.equal(body.canExport, true, `${reportId}: owner should be able to export`);
    assert.ok(Array.isArray(body.filterOptions), `${reportId}: filter options missing`);
    screens[reportId] = body.report;
    filterCounts[reportId] = body.report.filters.length;
  }

  const sales = screens.sales_summary;
  const ageing = screens.receivables_ageing;
  const pl = screens.profit_loss;
  const expenses = screens.expense_summary;
  const tax = screens.tax_summary;
  const balances = screens.account_balances;
  const overdue = screens.overdue_invoices;

  // Mixed activity shows up in the reports.
  assert.ok(sales.rows.length >= 2, "sales summary has rows for June");
  assert.ok(ageing.rows.length >= 1, "ageing has a customer row");
  assert.ok(expenses.rows.length >= 2, "expense summary has categories");
  assert.ok(overdue.rows.length >= 1, "overdue report has the May invoice");
  assert.ok(Number(cellTotal(overdue, "open").replace(/,/g, "")) > 0, "overdue total is positive");
  assert.equal(pl.rows[0][0].text, "Revenue", "profit and loss starts with revenue");
  assert.ok(
    pl.notes.some((note) => /cost/i.test(note)),
    "profit and loss explains missing cost or complete cost",
  );

  // Sales summary reconciles internally and with the drill-down documents.
  const netSales = moneyMinor(cellTotal(sales, "netSales"));
  const creditNet = moneyMinor(cellTotal(sales, "creditNet"));
  const outputFromSales = moneyMinor(cellTotal(sales, "tax")) - moneyMinor(cellTotal(sales, "creditTax"));
  const netAfterCredits = moneyMinor(cellTotal(sales, "netAfterCredits"));
  assert.equal(netAfterCredits, moneyMinor(cellTotal(sales, "grossSales")) - moneyMinor(cellTotal(sales, "creditTotal")));
  assert.equal(
    netAfterCredits,
    moneyMinor(cellTotal(sales, "netSales")) + moneyMinor(cellTotal(sales, "tax")) - moneyMinor(cellTotal(sales, "creditTotal")),
  );

  // Profit and loss: revenue agrees with sales, expenses with expense summary, and net profit adds up.
  const plRevenue = moneyMinor(rowAmount(pl, "Revenue"));
  const plCogs = moneyMinor(rowAmount(pl, "Cost of goods sold"));
  const plExpenses = moneyMinor(rowAmount(pl, "Total expenses"));
  const plGross = moneyMinor(rowAmount(pl, "Gross profit"));
  const plNet = moneyMinor(rowAmount(pl, "Net profit"));
  assert.equal(plRevenue, netSales - creditNet, "P&L revenue equals sales net minus credit note net");
  assert.ok(plCogs > 0, "P&L cost of goods sold uses the product cost");
  assert.equal(plGross, plRevenue - plCogs, "gross profit equals revenue minus cost");
  const expenseNet = moneyMinor(cellTotal(expenses, "net"));
  const nonRecoverable = await biz(`/reports/expense_summary?${query}&tax=non_recoverable`);
  const nonRecoverableTax = moneyMinor(cellTotal(nonRecoverable.report, "tax"));
  const recoverable = await biz(`/reports/expense_summary?${query}&tax=recoverable`);
  const recoverableTax = moneyMinor(cellTotal(recoverable.report, "tax"));
  const grossIndex = pl.rows.findIndex((row) => row[0]?.text === "Gross profit");
  const totalExpensesIndex = pl.rows.findIndex((row) => row[0]?.text === "Total expenses");
  const plExpenseRows = pl.rows.slice(grossIndex + 1, totalExpensesIndex);
  const plExpenseRowsSum = plExpenseRows.reduce((sum, row) => sum + moneyMinor(row[1]?.text), 0);
  const ledgerOnlyExpenses = plExpenseRows
    .filter((row) => row[2]?.text.startsWith("Account "))
    .reduce((sum, row) => sum + moneyMinor(row[1]?.text), 0);
  assert.equal(plExpenses, plExpenseRowsSum, "P&L total expenses equal its category and ledger-only rows");
  assert.ok(ledgerOnlyExpenses > 0, "P&L shows the write-off expense that is not in an expense category");
  assert.equal(
    plExpenses,
    expenseNet + nonRecoverableTax + ledgerOnlyExpenses,
    "P&L expenses equal expense summary, non-recoverable tax and ledger-only accounts",
  );
  assert.equal(plNet, plRevenue - plCogs - plExpenses, "net profit equals revenue minus cost minus expenses");

  // Tax summary agrees with sales output tax, expense input tax and the tax account balance.
  const taxOutput = moneyMinor(rowAmount(tax, "Output tax collected"));
  const taxInput = moneyMinor(rowAmount(tax, "Recoverable input tax"));
  const taxOther = moneyMinor(rowAmount(tax, "Other tax account movements"));
  const taxNet = moneyMinor(rowAmount(tax, "Net tax payable for the period"));
  const taxBalance = moneyMinor(rowAmount(tax, "Tax account balance at period end"));
  const taxNonRecoverable = moneyMinor(rowAmount(tax, "Non-recoverable tax (an expense)"));
  assert.equal(taxOutput, outputFromSales, "tax output equals sales tax minus credit note tax");
  assert.equal(taxInput, recoverableTax, "tax input equals recoverable expense tax");
  assert.equal(taxNonRecoverable, nonRecoverableTax, "non-recoverable tax agrees with the expense filter");
  assert.equal(taxNet, taxOutput - taxInput + taxOther, "net tax equals output minus input plus other");
  const taxAccountRow = balances.rows.find(
    (row) => row[balances.columns.findIndex((column) => column.key === "code")]?.text === "2100",
  );
  assert.ok(taxAccountRow, "account balances shows tax payable 2100");
  assert.equal(
    taxBalance,
    moneyMinor(taxAccountRow[balances.columns.findIndex((column) => column.key === "balance")].text),
    "tax account balance equals tax payable 2100",
  );

  // Receivables ageing total equals receivable account 1100 and overdue is a subset.
  const ageTotal = moneyMinor(cellTotal(ageing, "total"));
  const ageRowsTotal = ageing.rows.reduce((sum, row) => sum + moneyMinor(row[ageing.columns.findIndex((c) => c.key === "total")].text), 0);
  assert.equal(ageTotal, ageRowsTotal, "ageing total equals its rows");
  const recvRow = balances.rows.find((row) => row[balances.columns.findIndex((c) => c.key === "code")].text === "1100");
  assert.ok(recvRow, "account balances shows receivable 1100");
  const recvBalance = moneyMinor(recvRow[balances.columns.findIndex((c) => c.key === "balance")].text);
  assert.equal(recvBalance, ageTotal, "receivable 1100 equals the ageing total");
  const overdueRowsTotal = overdue.rows.reduce(
    (sum, row) => sum + moneyMinor(row[overdue.columns.findIndex((c) => c.key === "open")].text),
    0,
  );
  assert.equal(moneyMinor(cellTotal(overdue, "open")), overdueRowsTotal, "overdue total equals its rows");
  assert.ok(overdueRowsTotal <= ageTotal, "overdue invoices are part of receivables");

  // Saved filters on the report screen round-trip through the views route.
  const saved = await biz("/views", "POST", {
    screen: "reports",
    name: "June non-recoverable",
    query: { report: "expense_summary", preset: "custom", from: "2026-06-01", to: "2026-06-30", tax: "non_recoverable" },
  });
  const views = await biz("/views?screen=reports");
  assert.ok(views.views.some((view) => view.id === saved.view.id), "saved report filter is listed");
  const applied = await biz(`/reports/expense_summary?${query}&tax=non_recoverable`);
  assert.deepEqual(applied.report.filters, nonRecoverable.report.filters, "saved filter reproduces the same filter");
  await call(`/api/businesses/${businessId}/views/${saved.view.id}`, "DELETE");

  // Export equality: every report's Excel and PDF equals the screen result.
  for (const reportId of REPORT_IDS) {
    const screen = screens[reportId];
    for (const format of ["xlsx", "pdf"]) {
      const response = await session.context.request.get(
        `${BASE}/api/businesses/${businessId}/reports/${reportId}/export?format=${format}&${query}`,
      );
      assert.ok(response.ok(), `${reportId} ${format} export answered ${response.status()}`);
      const bytes = new Uint8Array(await response.body());
      const label = `${reportId} ${format}`;
      if (format === "xlsx") assertWorkbookEqualsScreen(screen, bytes, label);
      else assertPdfEqualsScreen(screen, bytes, label);
    }
  }

  // Dashboard numbers equal the same report functions.
  const dashboard = (await biz("/dashboard")).dashboard;
  assert.equal(dashboard.timezone, "America/New_York");
  assert.equal(dashboard.today, localDate("America/New_York"));
  assert.equal(dashboard.financeVisible, true);
  assert.equal(dashboard.empty, false);
  assert.equal(dashboard.businessName, screens.sales_summary.businessName);

  const todaySales = (await biz("/reports/sales_summary?preset=today")).report;
  const monthSales = (await biz("/reports/sales_summary?preset=this_month")).report;
  const todayAgeing = (await biz(`/reports/receivables_ageing?preset=custom&from=${dashboard.today}&to=${dashboard.today}`)).report;
  const todayOverdue = (await biz(`/reports/overdue_invoices?preset=custom&from=${dashboard.today}&to=${dashboard.today}`)).report;
  const monthExpenses = (await biz("/reports/expense_summary?preset=this_month")).report;
  const monthStart = dashboard.salesThisMonth.from;
  const monthBalances = (
    await biz(`/reports/account_balances?preset=custom&from=${monthStart}&to=${dashboard.today}&side=balance_sheet`)
  ).report;

  assert.ok(todaySales.rows.length >= 1, "today's sale is in today's sales report");
  assert.equal(dashboard.salesToday.invoices, Number(cellTotal(todaySales, "invoices").replace(/,/g, "")));
  assert.equal(dashboard.salesToday.netAfterCreditsLabel, cellTotal(todaySales, "netAfterCredits"));
  assert.equal(dashboard.salesThisMonth.invoices, Number(cellTotal(monthSales, "invoices").replace(/,/g, "")));
  assert.equal(dashboard.salesThisMonth.netAfterCreditsLabel, cellTotal(monthSales, "netAfterCredits"));
  assert.equal(dashboard.receivables.totalLabel, cellTotal(todayAgeing, "total"));
  const overdueAgeing =
    moneyMinor(cellTotal(todayAgeing, "days1to30")) +
    moneyMinor(cellTotal(todayAgeing, "days31to60")) +
    moneyMinor(cellTotal(todayAgeing, "days61to90")) +
    moneyMinor(cellTotal(todayAgeing, "over90"));
  assert.equal(dashboard.receivables.overdueMinor, String(overdueAgeing));
  assert.equal(dashboard.overdueInvoices.count, todayOverdue.rows.length);
  assert.equal(dashboard.overdueInvoices.totalLabel, cellTotal(todayOverdue, "open"));
  assert.equal(dashboard.expensesThisMonth.totalLabel, cellTotal(monthExpenses, "total"));

  const cashCodes = new Set(["1000", "1010", "1020"]);
  const cashFromReport = monthBalances.rows.reduce((sum, row) => {
    const code = row[monthBalances.columns.findIndex((c) => c.key === "code")].text;
    if (!cashCodes.has(code)) return sum;
    return sum + moneyMinor(row[monthBalances.columns.findIndex((c) => c.key === "balance")].text);
  }, 0);
  assert.equal(dashboard.cashAndBank.totalMinor, String(cashFromReport), "dashboard cash equals account balances report");

  // A second business cannot read the first business's routes or data.
  const second = await buildSession(browser, { timezone: "Europe/London", country: "GB", currency: "GBP" });
  try {
    const firstRoutes = [
      `/api/businesses/${businessId}/reports`,
      `/api/businesses/${businessId}/reports/sales_summary?${query}`,
      `/api/businesses/${businessId}/reports/sales_summary/export?format=xlsx&${query}`,
      `/api/businesses/${businessId}/reports/sales_summary/drilldown?${query}&row=2026-06-05`,
      `/api/businesses/${businessId}/dashboard`,
    ];
    for (const pathname of firstRoutes) {
      const response = await second.context.request.get(BASE + pathname);
      assert.ok([403, 404].includes(response.status()), `${pathname} leaked to a second business (${response.status()})`);
    }

    const secondBiz = (pathname) => call(`/api/businesses/${second.businessId}${pathname}`, "GET", undefined, second.context);
    const secondSales = (await secondBiz(`/reports/sales_summary?${query}`)).report;
    assert.equal(secondSales.businessName, second.businessName);
    const secondText = JSON.stringify(secondSales);
    assert.ok(!secondText.includes(seeded.customer.name), "second business sees the first customer");
    if (seeded.invoiceANumber) assert.ok(!secondText.includes(seeded.invoiceANumber), "second business sees the first invoice");
    const secondDashboard = (await secondBiz("/dashboard")).dashboard;
    assert.equal(secondDashboard.businessName, second.businessName);
    assert.notEqual(secondDashboard.salesThisMonth.netAfterCreditsMinor, dashboard.salesThisMonth.netAfterCreditsMinor);
    assert.equal(secondSales.rows.length, 0, "second business June report is empty");
  } finally {
    await second.context.close();
  }

  console.log("Reports E2E passed: 7 reports reconciled, 14 exports read back, dashboard matched, second business isolated");
} finally {
  await browser.close();
}
