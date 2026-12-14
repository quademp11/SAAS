/**
 * Signed-in review of the expense and account screens.
 *
 * Builds a real business through the API: a cash opening balance, three
 * expenses (one with an attachment), a transfer, a recurring template run by the
 * cron route, and one expense above the approval limit. Then it audits and
 * photographs /expenses and /accounts at 390, 820 and 1440 px in both themes,
 * saves the four exported files for a human to open, and checks keyboard focus.
 *
 *   SHOT_BASE=http://127.0.0.1:3100 EMAIL_OUTBOX_DIR=... EMAIL_CRON_SECRET=... bun run test:expenses
 */
import assert from "node:assert/strict";
import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { BASE, buildSession } from "./harness.mjs";

const shots = path.join(process.cwd(), "docs", "screenshots");
const statements = path.join(process.cwd(), "docs", "statements");
const widths = [390, 820, 1440];
const secret = process.env.EXPENSE_CRON_SECRET ?? process.env.EMAIL_CRON_SECRET ?? "ci-expense-cron-secret";

const browser = await chromium.launch();
const session = await buildSession(browser);
const { context: api, businessId } = session;
const today = new Date().toISOString().slice(0, 10);

async function call(pathname, method = "GET", data) {
  const response = await api.request.fetch(BASE + pathname, {
    method,
    data,
    headers: data === undefined ? {} : { "content-type": "application/json" },
  });
  const text = await response.text();
  const parsed = text ? JSON.parse(text) : {};
  if (!response.ok()) {
    throw new Error(`${method} ${pathname} → ${response.status()}: ${parsed?.error?.message ?? text.slice(0, 160)}`);
  }
  return parsed;
}

/* ------------------------------------------------------------------- data */

const accounts = (await call(`/api/businesses/${businessId}/accounts`)).accounts;
const cash = accounts.find((account) => account.code === "1000");
const bank = accounts.find((account) => account.code === "1010");
assert.ok(cash && bank, "cash and bank accounts exist");

await call(`/api/businesses/${businessId}/accounts/${cash.id}/opening-balance`, "POST", {
  amountMinor: "500000",
  asOfDate: today,
});
const categories = (await call(`/api/businesses/${businessId}/expense-categories`)).categories;
const general = categories[0];
const utilities = (await call(`/api/businesses/${businessId}/expense-categories`, "POST", { name: "Utilities" })).category;
const stationery = (await call(`/api/businesses/${businessId}/expense-categories`, "POST", { name: "Office supplies" })).category;

const rent = (
  await call(`/api/businesses/${businessId}/expenses`, "POST", {
    categoryId: general.id,
    amountMinor: "105000",
    taxRateBp: 500,
    spentOn: today,
    payee: "Al Noor Properties",
    description: "Shop rent",
    reference: "RENT-12",
    accountId: cash.id,
  })
).expense;

const attachment = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("review-receipt"),
]);
const upload = await api.request.post(
  `${BASE}/api/businesses/${businessId}/expenses/${rent.id}/attachments`,
  { multipart: { file: { name: "receipt.png", mimeType: "image/png", buffer: attachment } } },
);
assert.ok(upload.ok(), `attachment upload answered ${upload.status()}`);

await call(`/api/businesses/${businessId}/expenses`, "POST", {
  categoryId: utilities.id,
  amountMinor: "42500",
  spentOn: today,
  payee: "Dubai Electricity",
  accountId: cash.id,
});
await call(`/api/businesses/${businessId}/expenses`, "POST", {
  categoryId: stationery.id,
  amountMinor: "7800",
  spentOn: today,
  payee: "Gulf Stationery",
  accountId: cash.id,
});

await call(`/api/businesses/${businessId}/account-transfers`, "POST", {
  fromAccountId: cash.id,
  toAccountId: bank.id,
  amountMinor: "150000",
  transferredOn: today,
  reference: "Till to bank",
});

await call(`/api/businesses/${businessId}/expense-templates`, "POST", {
  categoryId: utilities.id,
  amountMinor: "45000",
  frequency: "monthly",
  startsOn: today,
  payee: "Dubai Electricity",
  accountId: bank.id,
});

const cron = await api.request.post(`${BASE}/api/businesses/${businessId}/expenses/recurring/run`, {
  headers: { "x-expense-cron-secret": secret },
});
assert.ok(cron.ok(), `expense cron answered ${cron.status()}`);
const cronBody = await cron.json();
assert.equal(cronBody.failed, 0, `cron reported a failure: ${JSON.stringify(cronBody)}`);

// Above the limit, so the list shows a waiting row with its two buttons.
await call(`/api/businesses/${businessId}/expenses/settings`, "PATCH", {
  approvalThresholdMinor: "50000",
  taxRecoverable: true,
});
await call(`/api/businesses/${businessId}/expenses`, "POST", {
  categoryId: stationery.id,
  amountMinor: "90000",
  spentOn: today,
  payee: "Office fit-out",
  accountId: cash.id,
});

/* --------------------------------------------------------------- browsers */

const state = await session.context.storageState();
const findings = [];
const keyboard = [];

async function open(url, theme, width, height = 960, waitFor) {
  const context = await browser.newContext({
    storageState: state,
    viewport: { width, height },
    colorScheme: theme,
    reducedMotion: "reduce",
  });
  await context.addInitScript((value) => localStorage.setItem("theme", value), theme);
  const page = await context.newPage();
  page.setDefaultTimeout(25000);
  await page.goto(url, { waitUntil: "domcontentloaded" });
  if (waitFor) await page.getByTestId(waitFor).first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  return { context, page };
}

async function audit(page, screen, theme, width) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  for (const violation of result.violations) {
    findings.push({
      screen,
      theme,
      width,
      id: violation.id,
      impact: violation.impact,
      nodes: violation.nodes.length,
      targets: violation.nodes.slice(0, 3).map((node) => node.target.join(" ")),
    });
  }
}

async function tabStops(page, screen) {
  const steps = [];
  for (let index = 0; index < 40; index += 1) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return { tag: "body" };
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return {
        tag: el.tagName.toLowerCase(),
        name:
          el.getAttribute("aria-label") ||
          (el.labels && el.labels[0] && el.labels[0].innerText.trim()) ||
          (el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 60) ||
          el.getAttribute("placeholder") ||
          el.getAttribute("href") ||
          "(no name)",
        indicator:
          (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== "none",
        inViewport: rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight,
      };
    });
    if (info.tag === "body") break;
    steps.push(info);
  }
  keyboard.push({
    screen,
    steps: steps.length,
    missingIndicator: steps.filter((item) => !item.indicator).map((item) => `${item.tag} · ${item.name}`),
    offscreen: steps.filter((item) => !item.inViewport).map((item) => `${item.tag} · ${item.name}`),
  });
}

async function flattenChrome(page) {
  await page.addStyleTag({
    content: `
      @media (min-width: 1024px) {
        body > div.min-h-dvh:has(> aside.fixed) { display: flex !important; align-items: stretch; }
        aside.fixed { position: static !important; flex: 0 0 248px; height: auto !important; }
        aside.fixed > div { height: 100vh !important; position: sticky; top: 0; }
        div[class*="ps-[248px]"] { padding-inline-start: 0 !important; flex: 1 1 auto; min-width: 0; }
      }
      nav.fixed { position: static !important; }
      header.sticky { position: static !important; }
    `,
  });
}

for (const theme of ["light", "dark"]) {
  for (const width of widths) {
    await mkdir(path.join(shots, theme), { recursive: true });
    for (const [screen, url, testId] of [
      ["expenses", `${BASE}/expenses`, "expenses-total"],
      ["accounts", `${BASE}/accounts`, "account-balance"],
    ]) {
      const { context, page } = await open(url, theme, width, 960, testId);
      await audit(page, screen, theme, width);
      await tabStops(page, screen);
      await flattenChrome(page);
      await page.screenshot({ path: path.join(shots, theme, `${screen}-${width}.png`), fullPage: true });
      console.log(`shot  ${screen} ${theme} ${width}`);
      await context.close();
    }
  }
}

for (const theme of ["light"]) {
  for (const width of [390, 1440]) {
    const height = width === 390 ? 844 : 960;
    const { context, page } = await open(`${BASE}/expenses`, theme, width, height, "expenses-total");
    await page.getByRole("button", { name: "New expense" }).click();
    await page.getByRole("dialog").waitFor();
    await audit(page, "expense-dialog", theme, width);
    await page.screenshot({ path: path.join(shots, theme, `expenses-new-${width}.png`), fullPage: false });
    console.log(`shot  expense dialog ${theme} ${width}`);
    await page.keyboard.press("Escape");
    await context.close();

    const accountsView = await open(`${BASE}/accounts`, theme, width, height, "account-balance");
    await accountsView.page.getByRole("button", { name: "Transfer", exact: true }).click();
    await accountsView.page.getByRole("dialog").waitFor();
    await audit(accountsView.page, "transfer-dialog", theme, width);
    await accountsView.page.screenshot({
      path: path.join(shots, theme, `accounts-transfer-${width}.png`),
      fullPage: false,
    });
    console.log(`shot  transfer dialog ${theme} ${width}`);
    await accountsView.context.close();
  }
}

/* ------------------------------------------------------------------ files */

await mkdir(statements, { recursive: true });
const files = [
  [`/api/businesses/${businessId}/expenses/export`, "expenses-list.pdf"],
  [`/api/businesses/${businessId}/expenses/export?format=xlsx`, "expenses-list.xlsx"],
  [`/api/businesses/${businessId}/accounts/${cash.id}/export`, "account-statement-Cash.pdf"],
  [`/api/businesses/${businessId}/accounts/${cash.id}/export?format=xlsx`, "account-statement-Cash.xlsx"],
];
for (const [endpoint, name] of files) {
  const response = await api.request.get(BASE + endpoint);
  assert.ok(response.ok(), `${name} answered ${response.status()}`);
  const body = Buffer.from(await response.body());
  assert.ok(body.length > 1000, `${name} is too small to be real`);
  await writeFile(path.join(statements, name), body);
  const info = await stat(path.join(statements, name));
  console.log(`file  ${name} (${info.size} bytes)`);
}

await browser.close();

await mkdir(path.join(process.cwd(), "docs", "a11y"), { recursive: true });
await writeFile(
  path.join(process.cwd(), "docs", "a11y", "expenses.json"),
  `${JSON.stringify({ screenshots: widths.length * 2 * 2 + 4, findings, keyboard }, null, 2)}\n`,
  "utf8",
);

assert.equal(findings.length, 0, `axe findings: ${JSON.stringify(findings.slice(0, 3))}`);
const keyboardProblems = keyboard.flatMap((screen) => [
  ...screen.missingIndicator.map((item) => `${screen.screen}: no visible ring on ${item}`),
  ...screen.offscreen.map((item) => `${screen.screen}: focus off-screen on ${item}`),
]);
assert.equal(keyboardProblems.length, 0, keyboardProblems.slice(0, 5).join("; "));
console.log("\nExpenses and accounts review passed");
