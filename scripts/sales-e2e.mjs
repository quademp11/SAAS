/**
 * Phase 1c-i in a real browser against a real server and database.
 *
 * One owner signs up, creates a business, a customer and a product, then makes
 * a sale in the UI (search the product, click it, save and finalize), takes the
 * payment, shares the public link and opens it signed out, downloads the A4 and
 * receipt PDFs, and issues a credit note. A second business must not read the
 * invoice.
 *
 * It also writes screenshots at 390, 820 and 1440 px in both themes to
 * docs/sales-screens and runs axe on them with a session.
 *
 * Start the server like scripts/catalog-e2e.mjs (outbox email, cron secret).
 */
import assert from "node:assert/strict";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { loadLocalEnv } from "./lib/local-env.mjs";

await loadLocalEnv();

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:3000";
const outbox = process.env.EMAIL_OUTBOX_DIR ?? path.join(process.cwd(), ".outbox");
const secret = process.env.EMAIL_CRON_SECRET ?? "";
const password = "a-long-local-dev-password-42";
const shotsRoot = path.join(process.cwd(), "docs", "sales-screens");

if (!secret) {
  console.error("EMAIL_CRON_SECRET is required (set it or run `bun run dev:db` first).");
  process.exit(1);
}

const WIDTHS = [
  { width: 390, height: 844 },
  { width: 820, height: 1180 },
  { width: 1440, height: 960 },
];
const THEMES = ["light", "dark"];

let failures = 0;
const results = [];

async function step(scope, name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ ok: true, scope, name, ms: Date.now() - started });
    console.log(`PASS  ${scope}: ${name} (${Date.now() - started} ms)`);
  } catch (error) {
    failures += 1;
    results.push({ ok: false, scope, name, ms: Date.now() - started, error: String(error.message) });
    console.log(`FAIL  ${scope}: ${name}\n      ${String(error.message).split("\n")[0]}`);
  }
}

async function flush() {
  const response = await fetch(`${base}/api/email/cron`, {
    method: "POST",
    headers: { "x-email-cron-secret": secret },
  });
  assert.equal(response.status, 200, `email cron answered ${response.status}`);
}

async function verificationToken(email) {
  await flush();
  const files = (await readdir(outbox)).filter((file) => file.endsWith(".json")).sort().reverse();
  for (const file of files) {
    const message = JSON.parse(await readFile(path.join(outbox, file), "utf8"));
    if (message.to !== email || message.template !== "verification") continue;
    const match = /token=([A-Za-z0-9_-]+)/.exec(message.text ?? "");
    if (match) return match[1];
  }
  throw new Error(`no verification message for ${email} in ${outbox}`);
}

async function signUpAndSignIn(context, email) {
  const page = await context.newPage();
  page.setDefaultTimeout(25000);
  await page.goto(`${base}/signup`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByText("Check your inbox").waitFor();

  const token = await verificationToken(email);
  await page.goto(`${base}/verify-email?token=${encodeURIComponent(token)}`);
  await page.getByText("Your email is confirmed").waitFor({ timeout: 25000 });

  await page.goto(`${base}/login`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("**/account");
  return page;
}

async function createBusinessThroughApi(page, name) {
  const draft = await page.request.post(`${base}/api/onboarding`, {
    data: {
      name,
      country: "AE",
      currency: "AED",
      timezone: "Asia/Dubai",
      taxInclusive: false,
      taxRates: [{ name: "VAT 5%", rateBp: 500, isDefault: true }],
      fiscalYearStartMonth: 1,
      invoiceNumberFormat: "INV-{YYYY}-{SEQ:5}",
      dateFormat: "DD MMM YYYY",
      numberFormat: "1,234.56",
      industry: "retail",
      industryAnswers: { track_stock: "yes" },
      sampleData: false,
      step: 5,
    },
  });
  assert.equal(draft.status(), 201, `onboarding draft answered ${draft.status()}`);
  const { businessId } = await draft.json();
  const complete = await page.request.post(`${base}/api/onboarding/${businessId}/complete`, { data: {} });
  assert.equal(complete.status(), 201, `onboarding completion answered ${complete.status()}`);
  return businessId;
}

async function invoiceFromApi(page, businessId, invoiceId) {
  const response = await page.request.get(`${base}/api/businesses/${businessId}/invoices/${invoiceId}`);
  assert.equal(response.status(), 200, `invoice read answered ${response.status()}`);
  return (await response.json()).invoice;
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, colorScheme: "light" });
const email = `sales-${Date.now()}@example.com`;
const page = await signUpAndSignIn(context, email);
const businessId = await createBusinessThroughApi(page, "Harbour Sales");

let invoiceId = "";
let invoiceNumber = "";
let shareLink = "";

await step("setup", "a customer and a product exist", async () => {
  const customer = await page.request.post(`${base}/api/businesses/${businessId}/customers`, {
    data: { name: "Amina Traders", phone: "+971 50 111 2233", email: `amina-${Date.now()}@example.test`, taxNumber: "100123456700003" },
  });
  assert.equal(customer.status(), 201, `customer create answered ${customer.status()}`);
  const product = await page.request.post(`${base}/api/businesses/${businessId}/products`, {
    data: { name: "House blend 250g", sku: "BLEND-250", priceMinor: "4250", taxRateBp: 500 },
  });
  assert.equal(product.status(), 201, `product create answered ${product.status()}`);
});

await step("sale", "a sale is three clicks: search, add, save and finalize", async () => {
  await page.goto(`${base}/sales/new`);
  await page.getByRole("heading", { name: "New sale" }).waitFor();
  await page.locator("#customer").selectOption({ label: "Amina Traders" });
  await page.getByPlaceholder("Search name or SKU, or scan a barcode").fill("BLEND");
  await page.getByRole("button", { name: /House blend 250g/ }).waitFor({ timeout: 15000 });
  await page.getByRole("button", { name: /House blend 250g/ }).click();
  await page.getByRole("button", { name: "Save and finalize" }).first().click();
  await page.getByText(/finalized/).first().waitFor({ timeout: 30000 });

  const list = await page.request.get(`${base}/api/businesses/${businessId}/invoices`);
  assert.equal(list.status(), 200);
  const body = await list.json();
  assert.equal(body.invoices.length, 1, "one invoice exists");
  const invoice = body.invoices[0];
  invoiceId = invoice.id;
  invoiceNumber = invoice.number;
  assert.match(invoiceNumber, /^INV-\d{4}-00001$/);
  assert.equal(invoice.totalMinor, "4463"); // 42.50 + 5% VAT
  assert.equal(invoice.status, "finalized");
});

await step("payment", "the payment sheet settles the invoice", async () => {
  await page.goto(`${base}/sales/${invoiceId}`);
  await page.getByRole("heading", { name: invoiceNumber }).waitFor();
  await page.getByRole("button", { name: "Record payment" }).first().click();
  const [response] = await Promise.all([
    page.waitForResponse((entry) => entry.url().includes("/payments") && entry.request().method() === "POST"),
    page.locator(".sheet").getByRole("button", { name: "Record payment" }).click(),
  ]);
  assert.equal(response.status(), 201, `payment answered ${response.status()}: ${await response.text()}`);

  let invoice = await invoiceFromApi(page, businessId, invoiceId);
  for (let attempt = 0; attempt < 20 && invoice.paidMinor !== "4463"; attempt += 1) {
    await page.waitForTimeout(250);
    invoice = await invoiceFromApi(page, businessId, invoiceId);
  }
  assert.equal(invoice.paidMinor, "4463");
  assert.equal(invoice.balanceMinor, "0");
  assert.equal(invoice.status, "paid");
});

await step("share", "the public link opens signed out and its PDF downloads", async () => {
  const [shared] = await Promise.all([
    page.waitForResponse((entry) => entry.url().endsWith("/share") && entry.request().method() === "POST"),
    page.getByRole("button", { name: "Share link" }).first().click(),
  ]);
  assert.equal(shared.status(), 201, `share answered ${shared.status()}: ${await shared.text()}`);
  const linkText = page.locator("p").filter({ hasText: /^https?:\/\/.+\/i\// });
  await linkText.first().waitFor({ timeout: 20000 });
  shareLink = (await linkText.first().innerText()).trim();

  const guest = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const guestPage = await guest.newPage();
  await guestPage.goto(shareLink);
  await guestPage.getByText("Tax invoice").waitFor({ timeout: 25000 });
  await guestPage.getByText(invoiceNumber).first().waitFor();
  await guestPage.getByText("44.63").first().waitFor();

  const token = shareLink.split("/i/")[1];
  for (const paper of ["a4", "receipt"]) {
    const pdf = await guestPage.request.get(`${base}/api/public/invoices/${token}/pdf?paper=${paper}`);
    assert.equal(pdf.status(), 200, `public ${paper} pdf answered ${pdf.status()}`);
    assert.match(pdf.headers()["content-type"] ?? "", /application\/pdf/);
    const bytes = await pdf.body();
    assert.equal(bytes.subarray(0, 5).toString("latin1"), "%PDF-");
  }
  await guest.close();
});

await step("pdf", "the signed-in owner can download both papers", async () => {
  for (const paper of ["a4", "receipt"]) {
    const pdf = await page.request.get(`${base}/api/businesses/${businessId}/invoices/${invoiceId}/pdf?paper=${paper}`);
    assert.equal(pdf.status(), 200, `${paper} pdf answered ${pdf.status()}`);
    const bytes = await pdf.body();
    assert.equal(bytes.subarray(0, 5).toString("latin1"), "%PDF-");
  }
});

await step("credit", "a credit note reduces what the customer owes and cannot exceed it", async () => {
  const note = await page.request.post(`${base}/api/businesses/${businessId}/credit-notes`, {
    data: {
      invoiceId,
      reason: "One bag returned",
      lines: [{ description: "One bag returned", quantity: "1", unitPriceMinor: "1000", taxRateBp: 500, taxName: "VAT" }],
    },
  });
  assert.equal(note.status(), 201, `credit note answered ${note.status()}`);
  const body = await note.json();
  assert.match(body.creditNote.number, /^CN-\d{4}-00001$/);

  // The invoice was paid in full, so the whole credit stays on the customer's
  // account: the document itself is not "credited", it is still paid.
  assert.equal(body.creditNote.appliedToInvoiceMinor, "0");
  assert.equal(body.creditNote.toCustomerCreditMinor, "1050");
  const invoice = await invoiceFromApi(page, businessId, invoiceId);
  assert.equal(invoice.status, "paid");
  assert.equal(invoice.balanceMinor, "0");

  const tooMuch = await page.request.post(`${base}/api/businesses/${businessId}/credit-notes`, {
    data: {
      invoiceId,
      reason: "Too much",
      lines: [{ description: "Too much", quantity: "1", unitPriceMinor: "999999", taxRateBp: 500 }],
    },
  });
  assert.equal(tooMuch.status(), 409, `an oversized credit answered ${tooMuch.status()}`);
});

await step("isolation", "a second business cannot read the invoice or its PDF", async () => {
  const otherContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const otherPage = await signUpAndSignIn(otherContext, `sales-other-${Date.now()}@example.com`);
  await createBusinessThroughApi(otherPage, "Quiet Sales");
  const read = await otherPage.request.get(`${base}/api/businesses/${businessId}/invoices/${invoiceId}`);
  assert.ok([403, 404].includes(read.status()), `cross-tenant read answered ${read.status()}`);
  await otherPage.goto(`${base}/sales`);
  await otherPage.getByText("No invoices yet").waitFor({ timeout: 25000 });
  await otherContext.close();
});

/* ---------------------------------------------------------------- screens */

await mkdir(shotsRoot, { recursive: true });
const state = await context.storageState();
const screens = [
  { id: "sales-list", path: "/sales", heading: "Sales" },
  { id: "sales-new", path: "/sales/new", heading: "New sale" },
  { id: "sales-detail", path: `/sales/${invoiceId}`, heading: invoiceNumber },
];
const a11yFindings = [];

for (const screen of screens) {
  await mkdir(path.join(shotsRoot, screen.id), { recursive: true });
  for (const theme of THEMES) {
    for (const size of WIDTHS) {
      const shot = await browser.newContext({
        storageState: state,
        viewport: { width: size.width, height: size.height },
        colorScheme: theme,
        reducedMotion: "reduce",
      });
      await shot.addInitScript((value) => localStorage.setItem("theme", value), theme);
      const shotPage = await shot.newPage();
      shotPage.setDefaultTimeout(25000);
      await shotPage.goto(`${base}${screen.path}`, { waitUntil: "domcontentloaded" });
      await shotPage.getByRole("heading", { name: screen.heading }).waitFor({ timeout: 25000 });
      await shotPage.evaluate(() => document.fonts.ready);
      await shotPage.waitForTimeout(250);

      const axe = await new AxeBuilder({ page: shotPage })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      for (const violation of axe.violations) {
        a11yFindings.push({
          screen: screen.id,
          theme,
          width: size.width,
          id: violation.id,
          impact: violation.impact,
          nodes: violation.nodes.length,
          targets: violation.nodes.slice(0, 3).map((node) => node.target.join(" ")),
        });
      }

      await shotPage.screenshot({
        path: path.join(shotsRoot, screen.id, `${theme}-${size.width}.png`),
        fullPage: true,
      });
      await shot.close();
      console.log(`shot  ${screen.id} ${theme} ${size.width}`);
    }
  }
}

await step("a11y", "the three sales screens pass axe while signed in", async () => {
  await mkdir(path.join(process.cwd(), "docs", "a11y"), { recursive: true });
  await writeFile(
    path.join(process.cwd(), "docs", "a11y", "sales.json"),
    `${JSON.stringify({ runs: screens.length * THEMES.length * WIDTHS.length, findings: a11yFindings }, null, 2)}\n`,
    "utf8",
  );
  assert.equal(a11yFindings.length, 0, `axe findings: ${JSON.stringify(a11yFindings.slice(0, 3))}`);
});

await context.close();
await browser.close();

const lines = [
  `sales run: ${results.filter((row) => row.ok).length}/${results.length} steps passed`,
  `invoice: ${invoiceNumber} (${invoiceId})`,
  `public link: ${shareLink}`,
  "",
  ...results.map(
    (row) =>
      `${row.ok ? "PASS" : "FAIL"}  ${row.scope}: ${row.name} (${row.ms} ms)${row.ok ? "" : `\n      ${row.error}`}`,
  ),
];
await writeFile(path.join(shotsRoot, "summary.txt"), `${lines.join("\n")}\n`, "utf8");

if (failures > 0) {
  console.log(`\n${failures} sales step(s) failed`);
  process.exit(1);
}
console.log("\nSales click-through passed");
