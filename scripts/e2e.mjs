/**
 * The click-through test.
 *
 * It needs no seeded database. `buildSession` signs up through the API, reads
 * the verification link from the outbox, signs in, finishes onboarding, and
 * issues one real invoice with VAT plus a partial payment and an opening
 * balance. Everything below then drives the real screens as that owner.
 */

import assert from "node:assert/strict";
import { chromium } from "playwright";
import { BASE, buildSession } from "./harness.mjs";

const browser = await chromium.launch();
const session = await buildSession(browser);
const page = await session.context.newPage();
page.setDefaultTimeout(15000);

const results = [];
let failed = 0;

async function step(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - started });
    console.log(`PASS  ${name}`);
  } catch (error) {
    failed += 1;
    results.push({ name, ok: false, ms: Date.now() - started, error: error.message });
    console.log(`FAIL  ${name}\n      ${error.message.split("\n")[0]}`);
  }
}

const norm = (value) => (value ?? "").replace(/\s+/g, " ").trim();
const balance = async () => norm(await page.getByTestId("customer-balance").textContent());

/* -------------------------------------------------- 1. the new account */
await step("dashboard: a fresh business shows its own name, not sample numbers", async () => {
  await page.goto(`${BASE}/dashboard`);
  await page.getByRole("heading", { level: 1 }).waitFor();
  assert.ok(await page.getByText(session.businessName).first().isVisible());
  assert.equal(await page.getByText("Marwa Trading").count(), 0);
  assert.equal(await page.getByRole("link", { name: "Reports" }).count(), 0);
  assert.equal(await page.getByText("c-1042").count(), 0);
});

/* ------------------------------------------------------- 2. the statement */
await step("ledger: the invoice, the payment and the opening balance make one balance", async () => {
  await page.goto(`${BASE}/customers/${session.customerId}`);
  await page.getByTestId("customer-balance").waitFor();
  // 210.00 invoice − 50.00 payment + 12.00 opening balance.
  assert.equal(await balance(), "AED 172.00");
  assert.ok(await page.getByText("Opening balance").first().isVisible());
  assert.ok(await page.getByText(/Payment received/).first().isVisible());
});

await step("ledger: five ageing buckets total the receivable", async () => {
  const labels = ["Current", "1–30 days", "31–60 days", "61–90 days", "Over 90 days"];
  for (const label of labels) assert.ok(await page.getByText(label, { exact: true }).first().isVisible());
  assert.ok(await page.getByText("AED 172.00").first().isVisible());
});

/* ---------------------------------------------------------- 3. a payment */
await step("ledger: receive a payment from the sheet and the balance falls", async () => {
  await page.getByRole("button", { name: "Receive payment", exact: true }).click();
  await page.locator("#pay-amount").fill("100.00");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByTestId("toast").last().waitFor();
  await page.waitForTimeout(300);
  assert.equal(await balance(), "AED 72.00");
});

await step("ledger: an opening balance needs a reason and posts a new row", async () => {
  await page.getByRole("button", { name: "Opening balance", exact: true }).click();
  await page.locator("#doc-amount").fill("30.00");
  await page.locator("#doc-reason").fill("Balance from the March notebook");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByTestId("toast").last().waitFor();
  await page.waitForTimeout(300);
  assert.equal(await balance(), "AED 102.00");
  assert.ok(await page.getByText("Balance from the March notebook").first().isVisible());
});

/* --------------------------------------------------------- 4. write-off */
await step("ledger: a bad-debt write-off needs a reason and clears the balance", async () => {
  await page.getByRole("button", { name: "Write off", exact: true }).click();
  await page.locator("#doc-reason").fill("Customer moved away and cannot be reached");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByTestId("toast").last().waitFor();
  await page.waitForTimeout(400);
  assert.equal(await balance(), "AED 0.00");
  assert.ok(await page.getByText("Bad debt written off").first().isVisible());
});

/* ------------------------------------------------- 5. statement exports */
await step("statement: the PDF downloads as a real PDF", async () => {
  const response = await session.context.request.get(
    `${BASE}/api/businesses/${session.businessId}/customers/${session.customerId}/statement`,
  );
  assert.equal(response.status(), 200);
  assert.match(response.headers()["content-type"] ?? "", /application\/pdf/);
  const body = await response.body();
  assert.equal(body.subarray(0, 5).toString(), "%PDF-");
});

await step("statement: the Excel download is a real workbook", async () => {
  const response = await session.context.request.get(
    `${BASE}/api/businesses/${session.businessId}/customers/${session.customerId}/statement?format=xlsx`,
  );
  assert.equal(response.status(), 200);
  assert.match(response.headers()["content-type"] ?? "", /spreadsheetml/);
  const body = await response.body();
  assert.equal(body.subarray(0, 2).toString(), "PK");
});

/* ------------------------------------------------------- 6. the reminder */
await step("reminder: drafts a WhatsApp link and queues an email, never sends", async () => {
  await page.getByRole("button", { name: "Reminder", exact: true }).click();
  await page.getByRole("button", { name: "Open WhatsApp draft" }).click();
  const link = page.getByRole("link", { name: "Open WhatsApp draft" });
  await link.waitFor();
  const href = await link.getAttribute("href");
  assert.match(href ?? "", /^https:\/\/wa\.me\/\d+\?text=/);
  await page.getByRole("button", { name: "Queue email" }).click();
  await page.getByTestId("toast").last().waitFor();
});

/* --------------------------------------------------------- 7. the theme */
await step("preferences: dark theme applies and persists after reload", async () => {
  await page.goto(`${BASE}/dashboard`);
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  assert.ok(await page.evaluate(() => document.documentElement.classList.contains("dark")));
  assert.equal(await page.evaluate(() => localStorage.getItem("theme")), "dark");
  await page.reload();
  assert.ok(await page.evaluate(() => document.documentElement.classList.contains("dark")));
});

await session.context.close();
await browser.close();

console.log(`\n${results.length - failed}/${results.length} steps passed`);
process.exit(failed === 0 ? 0 : 1);
