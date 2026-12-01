import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:3100";
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  colorScheme: "light",
});
const page = await context.newPage();
page.setDefaultTimeout(10000);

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
const total = async () => norm(await page.getByTestId("invoice-total").textContent());

/* ---------------------------------------------- 1. create an invoice */
await step("invoice: opens with computed totals", async () => {
  await page.goto(`${base}/sales/new`);
  await page.getByTestId("invoice-total").waitFor();
  assert.equal(await total(), "AED 621.18");
});

await step("invoice: quantity change recalculates tax and total", async () => {
  await page.getByRole("button", { name: "Increase Basmati Rice 5 kg quantity" }).click();
  assert.equal(await total(), "AED 663.08");
});

await step("invoice: add a product from the catalog sheet", async () => {
  await page.getByRole("button", { name: "Add item", exact: true }).click();
  await page.getByPlaceholder("Product name or SKU").fill("Coca");
  await page.getByRole("button", { name: /Coca-Cola 330 ml/ }).click();
  await page.waitForTimeout(150);
  assert.equal(await total(), "AED 665.71");
});

await step("invoice: record a payment in the sheet", async () => {
  await page.getByRole("button", { name: "Take a payment" }).click();
  await page.getByRole("button", { name: "Record payment" }).click();
  const toast = page.getByTestId("toast").last();
  await toast.waitFor();
  assert.match((await toast.textContent()) ?? "", /recorded as cash/i);
});

await step("invoice: save posts the invoice and shows the saved state", async () => {
  await page.getByRole("button", { name: "Save & send", exact: true }).first().click();
  const saved = page.getByTestId("invoice-saved");
  await saved.waitFor();
  assert.match((await saved.textContent()) ?? "", /INV-2026-0147 saved for Blue Ocean Cafe/);
});

/* ------------------------------------------- 2. record an udhaar payment */
await step("ledger: opens with the outstanding balance", async () => {
  await page.goto(`${base}/customers/c-1042`);
  await page.getByTestId("customer-balance").waitFor();
  assert.equal(norm(await page.getByTestId("customer-balance").textContent()), "AED 8,420.00");
});

await step("ledger: receive payment clears the balance and adds a ledger row", async () => {
  await page.getByRole("button", { name: "Receive payment", exact: true }).click();
  await page.getByRole("button", { name: /^Receive AED 8,420/ }).click();
  await page.getByTestId("toast").last().waitFor();
  await page.waitForTimeout(150);
  assert.equal(norm(await page.getByTestId("customer-balance").textContent()), "AED 0.00");
  assert.ok(await page.getByText("01 Dec 2026").first().isVisible());
});

/* --------------------------------------------- 3. change a plan price */
await step("admin: edit a plan price and publish a new version", async () => {
  await page.goto(`${base}/admin/plans`);
  const monthly = page.getByLabel("Monthly (USD)");
  await monthly.fill("32");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page.getByText(/v5 published/).waitFor();
  assert.equal(await monthly.inputValue(), "32");
});

/* ------------------------------------------ 4. switch theme and brand */
await step("preferences: dark theme applies and persists after reload", async () => {
  await page.goto(`${base}/dashboard`);
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  assert.ok(await page.evaluate(() => document.documentElement.classList.contains("dark")));
  assert.equal(await page.evaluate(() => localStorage.getItem("theme")), "dark");
  await page.reload();
  assert.ok(await page.evaluate(() => document.documentElement.classList.contains("dark")));
});

await step("preferences: Daftar brand applies and persists after reload", async () => {
  const brandButton = page.getByRole("button", { name: /switch brand direction/ });
  await brandButton.click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.brand), "b");
  assert.equal(norm(await brandButton.textContent()), "Daftar");
  assert.match((await brandButton.getAttribute("aria-label")) ?? "", /^Daftar/);
  await page.reload();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.brand), "b");
  assert.match(
    (await page.getByRole("button", { name: /switch brand direction/ }).getAttribute("aria-label")) ?? "",
    /^Daftar/,
  );
});

await browser.close();

console.log(`\n${results.length - failed}/${results.length} steps passed`);
process.exit(failed === 0 ? 0 : 1);
