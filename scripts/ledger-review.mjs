/**
 * Signed-in review of the customer statement screens.
 *
 * The catalogue script only audited the customer list. This one audits the
 * statement itself, the write-off sheet and the opening-balance sheet with a
 * real session and real documents, at 390, 820 and 1440 px in both themes. It
 * also regenerates the ledger screenshots, saves the statement PDF and workbook
 * so they can be opened by hand, and captures the two Saudi notices.
 *
 * Needs a production server and the file outbox, like scripts/catalog-e2e.mjs:
 *   SHOT_BASE=http://127.0.0.1:3100 EMAIL_OUTBOX_DIR=... EMAIL_CRON_SECRET=...
 */
import assert from "node:assert/strict";
import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { BASE, buildSession, buildUser } from "./harness.mjs";

const shots = path.join(process.cwd(), "docs", "screenshots");
const statements = path.join(process.cwd(), "docs", "statements");
const widths = [390, 820, 1440];

const browser = await chromium.launch();
const session = await buildSession(browser);
const url = `${BASE}/customers/${session.customerId}`;
const state = await session.context.storageState();

const findings = [];
const keyboard = [];

async function open(theme, width, height = 960) {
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
  await page.getByTestId("customer-balance").waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(200);
  return { context, page };
}

function audit(page, screen, theme, width) {
  return new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze()
    .then((result) => {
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
    });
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
          (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) ||
          style.boxShadow !== "none",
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
      [data-mobile-actionbar] { display: none !important; }
    `,
  });
}

async function closeSheet(page) {
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" }).catch(() => {});
}

for (const theme of ["light", "dark"]) {
  for (const width of widths) {
    const { context, page } = await open(theme, width);
    await audit(page, "statement", theme, width);
    await tabStops(page, "statement");
    await mkdir(path.join(shots, theme), { recursive: true });
    await flattenChrome(page);
    await page.screenshot({ path: path.join(shots, theme, `customer-ledger-${width}.png`), fullPage: true });
    console.log(`shot  statement ${theme} ${width}`);
    await context.close();
  }
}

/* ------------------------------------------------ sheets, audited while open */

for (const theme of ["light", "dark"]) {
  for (const width of [390, 1440]) {
    for (const [screen, button] of [
      ["write-off", "Write off"],
      ["opening-balance", "Opening balance"],
    ]) {
      const { context, page } = await open(theme, width, width === 390 ? 844 : 960);
      await page.getByRole("button", { name: button, exact: true }).click();
      await page.getByRole("dialog").waitFor();
      await page.waitForTimeout(250);
      assert.equal(await page.getByRole("dialog").count(), 1, `${screen}: more than one dialog is open`);
      await audit(page, screen, theme, width);
      await tabStops(page, screen);
      // A tab focus must not land behind the sheet: the panel holds focus.
      const behind = await page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"]');
        return !dialog || !dialog.contains(document.activeElement);
      });
      assert.equal(behind, false, `${screen}: focus escaped the sheet`);
      const file = path.join(shots, theme, `customer-ledger-${screen}-${width}.png`);
      await page.screenshot({ path: file, fullPage: false });
      console.log(`shot  ${screen} ${theme} ${width}`);
      await closeSheet(page);
      await context.close();
    }
  }
}

/* ------------------------------------------------- statement PDF and workbook */

await mkdir(statements, { recursive: true });
for (const [format, name] of [
  ["pdf", "customer-statement-Amina-Traders.pdf"],
  ["xlsx", "customer-statement-Amina-Traders.xlsx"],
]) {
  const response = await session.context.request.get(
    `${BASE}/api/businesses/${session.businessId}/customers/${session.customerId}/statement${format === "xlsx" ? "?format=xlsx" : ""}`,
  );
  assert.ok(response.ok(), `statement ${format} answered ${response.status()}`);
  const body = Buffer.from(await response.body());
  assert.ok(body.length > 1000, `statement ${format} is too small to be real`);
  await writeFile(path.join(statements, name), body);
  const info = await stat(path.join(statements, name));
  console.log(`file  ${name} (${info.size} bytes)`);
}

/* ------------------------------------------------------------ Saudi notices */

const saudi = await buildSession(browser, { country: "SA", currency: "SAR", timezone: "Asia/Riyadh" });
const saudiInvoice = `${BASE}/sales/${saudi.invoiceId}`;
for (const width of [390, 1440]) {
  const context = await browser.newContext({ storageState: await saudi.context.storageState(), viewport: { width, height: 960 }, colorScheme: "light", reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto(saudiInvoice, { waitUntil: "domcontentloaded" });
  await page.getByText(/Not a ZATCA e-invoice/).first().waitFor();
  await mkdir(path.join(shots, "light"), { recursive: true });
  await flattenChrome(page);
  await page.screenshot({ path: path.join(shots, "light", `saudi-invoice-notice-${width}.png`), fullPage: true });
  await audit(page, "saudi-invoice", "light", width);
  console.log(`shot  saudi invoice notice ${width}`);
  await context.close();
}
await saudi.context.close();

const newcomer = await buildUser(browser);
{
  const page = await newcomer.context.newPage();
  await page.goto(`${BASE}/onboarding`, { waitUntil: "domcontentloaded" });
  const country = page.getByLabel("Country");
  await country.selectOption("SA");
  await page.getByText(/Saudi e-invoicing \(ZATCA\) is not included yet/).waitFor();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 960 });
    await page.waitForTimeout(200);
    await mkdir(path.join(shots, "light"), { recursive: true });
    await flattenChrome(page);
    await page.screenshot({ path: path.join(shots, "light", `onboarding-saudi-notice-${width}.png`), fullPage: true });
    await audit(page, "onboarding-saudi", "light", width);
    console.log(`shot  saudi onboarding notice ${width}`);
  }
  await newcomer.context.close();
}

await browser.close();

await mkdir(path.join(process.cwd(), "docs", "a11y"), { recursive: true });
await writeFile(
  path.join(process.cwd(), "docs", "a11y", "ledger.json"),
  `${JSON.stringify({ screenshots: widths.length * 2 + 8 + 4, findings, keyboard }, null, 2)}\n`,
  "utf8",
);

assert.equal(findings.length, 0, `axe findings: ${JSON.stringify(findings.slice(0, 3))}`);
const keyboardProblems = keyboard.flatMap((screen) => [
  ...screen.missingIndicator.map((item) => `${screen.screen}: no visible ring on ${item}`),
  ...screen.offscreen.map((item) => `${screen.screen}: focus off-screen on ${item}`),
]);
assert.equal(keyboardProblems.length, 0, keyboardProblems.slice(0, 5).join("; "));
console.log("\nLedger review passed");
