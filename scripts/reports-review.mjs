/**
 * Signed-in review of the dashboard and every report screen.
 *
 * Builds a real New York business through the API with mixed activity, then
 * audits and photographs /dashboard and all seven /reports/<id> screens at
 * 390, 820 and 1440 px in both themes, checks keyboard focus, opens the sales
 * drill-down, and saves each report's Excel and PDF for a human to open.
 *
 *   SHOT_BASE=http://127.0.0.1:3100 EMAIL_OUTBOX_DIR=... EMAIL_CRON_SECRET=... bun run test:reports
 */
import assert from "node:assert/strict";
import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { BASE, buildSession } from "./harness.mjs";
import { seedMixedReports } from "./reports-fixture.mjs";

const REPORT_IDS = [
  ["sales_summary", "report-sales-summary"],
  ["receivables_ageing", "report-receivables-ageing"],
  ["profit_loss", "report-profit-loss"],
  ["expense_summary", "report-expense-summary"],
  ["tax_summary", "report-tax-summary"],
  ["account_balances", "report-account-balances"],
  ["overdue_invoices", "report-overdue-invoices"],
];

const shots = path.join(process.cwd(), "docs", "screenshots");
const statements = path.join(process.cwd(), "docs", "statements", "reports");
const widths = [390, 820, 1440];

function localDate(timeZone, date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function addDays(dateText, days) {
  const date = new Date(`${dateText}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const browser = await chromium.launch();
const session = await buildSession(browser, { timezone: "America/New_York", country: "US", currency: "USD" });
const businessId = session.businessId;
const state = await session.context.storageState();

async function apiCall(pathname, method = "GET", data) {
  const response = await session.context.request.fetch(BASE + pathname, {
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

const biz = (pathname, method = "GET", data) => apiCall(`/api/businesses/${businessId}${pathname}`, method, data);

/* ------------------------------------------------------------------- data */

const today = localDate("America/New_York");
const monthStart = `${today.slice(0, 8)}01`;
const seeded = await seedMixedReports(biz, businessId, {
  opening: monthStart,
  invoiceA: today,
  dueA: today,
  invoiceB: addDays(today, -40),
  dueB: addDays(today, -10),
  payment: today,
  credit: today,
  customerOpening: addDays(today, -60),
  writeOff: today,
  expenseRecoverable: today,
  expenseNonRecoverable: today,
  expenseUtilities: today,
  transfer: today,
});
assert.ok(seeded.invoiceA, "review business has a finalized sale");
// A recurring template due today puts the job-status warning on the dashboard.
await biz("/expense-templates", "POST", {
  categoryId: seeded.utilities.id,
  amountMinor: "45000",
  frequency: "monthly",
  startsOn: today,
  payee: "City Power",
  accountId: seeded.bank.id,
});

/* --------------------------------------------------------------- browsers */

async function open(url, theme, width, height, waitFor) {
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
  await page.getByTestId(waitFor).first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  return { context, page };
}

const findings = [];
const keyboard = [];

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

/** Keep fixed chrome from repeating down a full-page capture. */
async function blurActive(page) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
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

const screens = [
  ["dashboard", `${BASE}/dashboard`, "dashboard-figures"],
  ...REPORT_IDS.map(([id, name]) => [name, `${BASE}/reports/${id}`, "report-result"]),
];

let screenshotCount = 0;
for (const theme of ["light", "dark"]) {
  for (const width of widths) {
    await mkdir(path.join(shots, theme), { recursive: true });
    for (const [screen, url, testId] of screens) {
      const height = width === 390 ? 844 : 960;
      const { context, page } = await open(url, theme, width, height, testId);
      await audit(page, screen, theme, width);
      await tabStops(page, screen);
      await blurActive(page);
      await flattenChrome(page);
      await page.screenshot({ path: path.join(shots, theme, `${screen}-${width}.png`), fullPage: true });
      screenshotCount += 1;
      console.log(`shot  ${screen} ${theme} ${width}`);
      await context.close();
    }
  }
}

/* --------------------------------------------------------- drill-down view */

for (const theme of ["light", "dark"]) {
  await mkdir(path.join(shots, theme), { recursive: true });
  const { context, page } = await open(`${BASE}/reports/sales_summary`, theme, 1440, 960, "report-result");
  const drillButton = page.getByRole("button", { name: /^Show underlying documents for/ }).first();
  await drillButton.waitFor();
  await drillButton.click();
  await page.getByTestId("drilldown-panel").waitFor();
  await page.getByTestId("drilldown-panel").locator("table").waitFor();
  await page.waitForTimeout(200);
  await audit(page, "report-sales-drilldown", theme, 1440);
  await flattenChrome(page);
  await page.screenshot({ path: path.join(shots, theme, "report-sales-drilldown-1440.png"), fullPage: true });
  screenshotCount += 1;
  console.log(`shot  drill-down ${theme} 1440`);
  await context.close();
}

/* ------------------------------------------------------------------ files */

/* ------------------------------------------------ new-business empty dashboard */

const empty = await buildSession(browser, { timezone: "America/New_York", country: "US", currency: "USD", empty: true });
try {
  const emptyPage = await empty.context.newPage();
  emptyPage.setDefaultTimeout(25000);
  await emptyPage.goto(`${BASE}/dashboard`, { waitUntil: "domcontentloaded" });
  await emptyPage.getByTestId("dashboard-empty").waitFor();
  const emptyText = await emptyPage.getByTestId("dashboard-empty").innerText();
  assert.ok(emptyText.includes("Your business is ready and empty"), "empty dashboard title is missing");
  assert.ok(emptyText.includes("record a sale or an expense"), "empty dashboard body is missing");
  await audit(emptyPage, "dashboard-empty", "light", 1440);
  console.log("check empty dashboard state");
  await emptyPage.close();
} finally {
  await empty.context.close();
}

/* ------------------------------------------------------------------ files */

await mkdir(statements, { recursive: true });
for (const [reportId] of REPORT_IDS) {
  for (const format of ["pdf", "xlsx"]) {
    const response = await session.context.request.get(
      `${BASE}/api/businesses/${businessId}/reports/${reportId}/export?format=${format}&preset=this_month`,
    );
    assert.ok(response.ok(), `${reportId} ${format} answered ${response.status()}`);
    const body = Buffer.from(await response.body());
    assert.ok(body.length > 1000, `${reportId} ${format} is too small to be real`);
    const name = `${reportId}.${format}`;
    await writeFile(path.join(statements, name), body);
    const info = await stat(path.join(statements, name));
    console.log(`file  ${name} (${info.size} bytes)`);
  }
}

await browser.close();

await mkdir(path.join(process.cwd(), "docs", "a11y"), { recursive: true });
await writeFile(
  path.join(process.cwd(), "docs", "a11y", "reports.json"),
  `${JSON.stringify({ screenshots: screenshotCount, findings, keyboard }, null, 2)}\n`,
  "utf8",
);

assert.equal(findings.length, 0, `axe findings: ${JSON.stringify(findings.slice(0, 3))}`);
const keyboardProblems = keyboard.flatMap((screen) => [
  ...screen.missingIndicator.map((item) => `${screen.screen}: no visible ring on ${item}`),
  ...screen.offscreen.map((item) => `${screen.screen}: focus off-screen on ${item}`),
]);
assert.equal(keyboardProblems.length, 0, keyboardProblems.slice(0, 5).join("; "));
console.log(`\nReports and dashboard review passed (${screenshotCount} screenshots)`);
