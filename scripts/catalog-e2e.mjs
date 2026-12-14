/**
 * Phase 1b-ii in a real browser against a real server and database.
 *
 * One owner signs up, completes setup through the API (the wizard has its own
 * click-through), then drives the new screens: a custom field, a customer and a
 * product that use it, a 200-row spreadsheet with 5 bad rows, the corrected
 * commit, undo, Ctrl+K search and a CSV export. A second business is created and
 * must see none of it.
 *
 * It also writes screenshots of every new screen at 390, 820 and 1440 px in
 * both themes for review; CI uploads them as an artifact.
 *
 * Needs a server started like scripts/wizard-e2e.mjs (outbox email provider and
 * EMAIL_CRON_SECRET).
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
const shotsRoot = path.join(process.cwd(), "docs", "catalog-screens");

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
const SCREENS = [
  { id: "customers", path: "/customers", heading: "Customers" },
  { id: "products", path: "/products", heading: "Products and services" },
  { id: "suppliers", path: "/suppliers", heading: "Suppliers" },
  { id: "import", path: "/import", heading: "Import customers or products" },
];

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

function csv(rows) {
  return rows
    .map((row) =>
      row
        .map((cell) => (/[",\n]/.test(cell) ? `"${String(cell).replace(/"/g, '""')}"` : cell))
        .join(","),
    )
    .join("\n");
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, colorScheme: "light" });
const email = `catalog-${Date.now()}@example.com`;
const page = await signUpAndSignIn(context, email);
const businessId = await createBusinessThroughApi(page, "Harbour Catalogue");

await step("account menu", "the mobile account link keeps one name while the business loads", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  const loaded = page.waitForResponse(
    (response) => response.url().includes("/api/onboarding") && response.ok(),
  );
  await page.goto(`${base}/customers`, { waitUntil: "domcontentloaded" });
  const link = page.getByRole("link", { name: "Account menu", exact: true });
  await link.waitFor();
  assert.equal(await link.getAttribute("aria-label"), "Account menu", "the loading label changed");
  await loaded;
  await page.waitForTimeout(300);
  assert.equal(
    await link.getAttribute("aria-label"),
    "Account menu",
    "the label changed once the business loaded",
  );
  await page.setViewportSize({ width: 1440, height: 960 });
});

await step("customers", "a custom field is created and used on a customer", async () => {
  const field = await page.request.post(`${base}/api/businesses/${businessId}/fields`, {
    data: { entity: "customer", label: "Loyalty tier", kind: "select", options: ["Gold", "Silver"] },
  });
  assert.equal(field.status(), 201, `field create answered ${field.status()}`);
  const dateField = await page.request.post(`${base}/api/businesses/${businessId}/fields`, {
    data: { entity: "customer", label: "Birthday", kind: "date" },
  });
  assert.equal(dateField.status(), 201);

  await page.goto(`${base}/customers`);
  await page.getByRole("heading", { name: "Customers", exact: true }).waitFor();
  await page.getByRole("button", { name: /New customer/ }).first().click();
  await page.getByLabel(/^Name/).fill("Amina Traders");
  await page.getByLabel(/^Phone/).fill("+971 50 111 2233");
  await page.getByLabel(/^Email/).fill("amina@example.test");
  await page.getByLabel("Loyalty tier").selectOption("Gold");
  await page.getByLabel("Birthday").fill("1990-04-02");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("cell", { name: "Amina Traders", exact: true }).waitFor();
});

await step("products", "an owner creates a category inline and a product with a price", async () => {
  await page.goto(`${base}/products`);
  await page.getByRole("heading", { name: "Products and services" }).waitFor();
  await page.getByRole("button", { name: /New product/ }).first().click();
  await page.getByLabel(/^Name/).fill("House blend 250g");
  await page.getByLabel(/^SKU/).fill("BLEND-250");
  await page.getByRole("button", { name: "New Category" }).click();
  await page.getByLabel("Category name").fill("Coffee");
  await page.getByRole("button", { name: "Add Category" }).click();
  await page.getByLabel(/^Price/).fill("42.50");
  await page.getByLabel("Track stock").click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("cell", { name: "House blend 250g", exact: true }).waitFor();
});

await step("import", "200 rows with 5 bad ones are reported, then 200 commit and undo", async () => {
  const seen = [];
  page.on("response", async (response) => {
    if (!response.url().includes("/imports")) return;
    seen.push(`${response.status()} ${(await response.text().catch(() => "")).slice(0, 400)}`);
  });
  await page.goto(`${base}/import`);
  await page.getByRole("heading", { name: "Import customers or products" }).waitFor();
  await page.getByLabel("Spreadsheet").setInputFiles({
    name: "customers.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      csv([
        ["Name", "Phone", "Email"],
        ...Array.from({ length: 195 }, (_, index) => [`Import ${index}`, `+9716${String(index).padStart(7, "0")}`, `ok${index}@example.test`]),
        ...Array.from({ length: 5 }, () => ["", "", "bad@example.test"]),
      ]),
    ),
  });
  try {
    await page.getByText("200 data rows").waitFor();
  } catch (error) {
    const text = (await page.locator("body").innerText()).slice(0, 700);
    throw new Error(`${error.message}\nimport responses: ${seen.join(" | ")}\npage: ${text}`);
  }
  await page.getByRole("button", { name: "Check rows" }).click();
  await page.getByText("5 rows need fixing").first().waitFor({ timeout: 30000 });
  assert.equal(await page.getByRole("button", { name: /^Import \d+ rows/ }).isDisabled(), true);

  await page.getByLabel("Spreadsheet").setInputFiles({
    name: "customers-clean.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      csv([
        ["Name", "Phone", "Email"],
        ...Array.from({ length: 200 }, (_, index) => [`Import ${index}`, `+9716${String(index).padStart(7, "0")}`, `ok${index}@example.test`]),
      ]),
    ),
  });
  await page.getByText("200 data rows").waitFor();
  await page.getByRole("button", { name: "Check rows" }).click();
  await page.getByText("200 rows ready").first().waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: /^Import 200 rows/ }).click();
  await page.getByRole("heading", { name: "Imported 200 rows" }).waitFor({ timeout: 60000 });

  await page.getByRole("button", { name: "Undo this import" }).click();
  await page.locator(".sheet").getByRole("button", { name: "Undo this import" }).click();
  await page.getByText(/Import undone: 200 rows archived/).waitFor({ timeout: 30000 });
});

await step("search", "Ctrl+K finds the customer and the product", async () => {
  await page.goto(`${base}/dashboard`);
  await page.getByText("Harbour Catalogue").first().waitFor();
  await page.keyboard.press("Control+k");
  await page.getByLabel("Search commands").fill("Amina");
  await page.getByRole("button", { name: /Amina Traders/ }).waitFor({ timeout: 15000 });
  await page.getByLabel("Search commands").fill("House blend");
  await page.getByRole("button", { name: /House blend 250g/ }).waitFor({ timeout: 15000 });
  await page.keyboard.press("Escape");
});

await step("export", "the customers CSV downloads and includes the row", async () => {
  await page.goto(`${base}/customers`);
  await page.getByRole("cell", { name: "Amina Traders", exact: true }).waitFor();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "CSV" }).click(),
  ]);
  const file = await download.path();
  const contents = await readFile(file, "utf8");
  assert.match(contents, /Amina Traders/);
  assert.doesNotMatch(contents, /Import 0/);
});

await step("isolation", "a second business sees none of the first business's rows", async () => {
  const otherContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const otherPage = await signUpAndSignIn(otherContext, `catalog-other-${Date.now()}@example.com`);
  await createBusinessThroughApi(otherPage, "Quiet Books");
  await otherPage.goto(`${base}/customers`);
  await otherPage.getByText("No customers yet").waitFor({ timeout: 25000 });
  await otherPage.keyboard.press("Control+k");
  await otherPage.getByLabel("Search commands").fill("Amina");
  await otherPage.getByText(/Nothing matches/).waitFor({ timeout: 15000 });
  const response = await otherPage.request.get(`${base}/api/businesses/${businessId}/customers`);
  assert.ok([403, 404].includes(response.status()), `cross-tenant list answered ${response.status()}`);
  await otherContext.close();
});

/* ---------------------------------------------------------------- screens */

await mkdir(shotsRoot, { recursive: true });
const state = await context.storageState();
const a11yFindings = [];
for (const screen of SCREENS) {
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

      // The shared a11y script runs signed out, so these four screens were only
      // ever audited as the login redirect. Audit them here, with a session.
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

/* ------------------------------------------------ signed-in keyboard pass */

const keyboard = [];
for (const screen of SCREENS) {
  const kbContext = await browser.newContext({
    storageState: state,
    viewport: { width: 1440, height: 960 },
    colorScheme: "light",
  });
  const kbPage = await kbContext.newPage();
  kbPage.setDefaultTimeout(25000);
  await kbPage.goto(`${base}${screen.path}`, { waitUntil: "domcontentloaded" });
  await kbPage.getByRole("heading", { name: screen.heading }).waitFor({ timeout: 25000 });

  const sequence = [];
  for (let index = 0; index < 40; index += 1) {
    await kbPage.keyboard.press("Tab");
    const info = await kbPage.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return { tag: "body", name: "" };
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const text = (el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 60);
      return {
        tag: el.tagName.toLowerCase(),
        name:
          el.getAttribute("aria-label") ||
          text ||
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
    sequence.push(info);
  }

  keyboard.push({
    screen: screen.id,
    steps: sequence.length,
    missingIndicator: sequence.filter((item) => !item.indicator).map((item) => `${item.tag} · ${item.name}`),
    offscreen: sequence.filter((item) => !item.inViewport).map((item) => `${item.tag} · ${item.name}`),
  });
  await kbContext.close();
}

await step("a11y", "the four new screens pass axe and keyboard checks while signed in", async () => {
  await mkdir(path.join(process.cwd(), "docs", "a11y"), { recursive: true });
  await writeFile(
    path.join(process.cwd(), "docs", "a11y", "catalog.json"),
    `${JSON.stringify(
      { runs: SCREENS.length * THEMES.length * WIDTHS.length, findings: a11yFindings, keyboard },
      null,
      2,
    )}\n`,
    "utf8",
  );
  assert.equal(a11yFindings.length, 0, `axe findings: ${JSON.stringify(a11yFindings.slice(0, 3))}`);
  const keyboardProblems = keyboard.flatMap((screen) => [
    ...screen.missingIndicator.map((item) => `${screen.screen}: no visible ring on ${item}`),
    ...screen.offscreen.map((item) => `${screen.screen}: focus off-screen on ${item}`),
  ]);
  assert.equal(keyboardProblems.length, 0, keyboardProblems.slice(0, 5).join("; "));
});

await context.close();
await browser.close();

await mkdir(shotsRoot, { recursive: true });
const lines = [
  `catalog run: ${results.filter((row) => row.ok).length}/${results.length} steps passed`,
  "",
  ...results.map(
    (row) =>
      `${row.ok ? "PASS" : "FAIL"}  ${row.scope}: ${row.name} (${row.ms} ms)${
        row.ok ? "" : `\n      ${row.error}`
      }`,
  ),
];
await writeFile(path.join(shotsRoot, "summary.txt"), `${lines.join("\n")}\n`, "utf8");

if (failures > 0) {
  console.log(`\n${failures} catalog step(s) failed`);
  process.exit(1);
}
console.log("\nCatalog click-through passed");
