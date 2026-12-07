/**
 * The onboarding wizard in a real browser, end to end, against a real server
 * and database.
 *
 * For retail, pharmacy and salon it signs up, verifies through the local
 * outbox, signs in, then walks every step: back and next, a country change that
 * must move the currency, the tax name and the date format, the trade-specific
 * questions, the sample-data switch, and the review. It closes the browser
 * (a fresh context with the same cookies) to prove the draft resumes on the
 * server, finishes setup, and checks the dashboard checklist and the one-click
 * sample-data control.
 *
 * It also writes screenshots of every wizard step and the dashboard checklist
 * at 390, 820 and 1440 px in both themes, for review. CI uploads them as an
 * artifact; they are not committed.
 *
 * Needs a server started by `bun run dev` (or the CI production server) with
 * EMAIL_PROVIDER=outbox and EMAIL_CRON_SECRET set, like scripts/auth-e2e.mjs.
 */
import assert from "node:assert/strict";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { loadLocalEnv } from "./lib/local-env.mjs";

await loadLocalEnv();

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:3000";
const outbox = process.env.EMAIL_OUTBOX_DIR ?? path.join(process.cwd(), ".outbox");
const secret = process.env.EMAIL_CRON_SECRET ?? "";
const password = "a-long-local-dev-password-42";
const shotsRoot = path.join(process.cwd(), "docs", "wizard-screens");

if (!secret) {
  console.error("EMAIL_CRON_SECRET is required (set it or run `bun run dev:db` first).");
  process.exit(1);
}

const STEP_HEADINGS = [
  "Let's set up your business",
  "How do you handle money and tax?",
  "What kind of business is this?",
  "Start with sample data?",
  "Ready to start",
];

const PERSONAS = [
  {
    id: "retail",
    name: "Harbour Grocers",
    country: { label: "Pakistan", code: "PK", currency: "PKR", tax: "GST", dateFormat: "DD/MM/YYYY" },
    trade: "Retail shop",
    answers: async (page) => {
      await page.getByRole("button", { name: "Yes", exact: true }).first().click();
    },
  },
  {
    id: "pharmacy",
    name: "Noor Pharmacy",
    country: { label: "India", code: "IN", currency: "INR", tax: "GST", dateFormat: "DD/MM/YYYY" },
    trade: "Pharmacy",
    answers: async (page) => {
      await page.getByRole("button", { name: "Yes", exact: true }).nth(0).click();
      await page.getByRole("button", { name: "Yes", exact: true }).nth(1).click();
    },
  },
  {
    id: "salon",
    name: "Layla Studio",
    country: { label: "United States", code: "US", currency: "USD", tax: "Sales tax", dateFormat: "MM/DD/YYYY" },
    trade: "Salon & barber",
    answers: async (page) => {
      await page.getByLabel("How many stylists or chairs?").selectOption("2-3");
    },
  },
];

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

async function headingStep(page) {
  for (let index = 0; index < STEP_HEADINGS.length; index += 1) {
    if (await page.getByRole("heading", { name: STEP_HEADINGS[index] }).isVisible()) return index + 1;
  }
  return 0;
}

/** Move the wizard to a step with the real Back/Continue buttons. */
async function goToStep(page, target) {
  for (let guard = 0; guard < 8; guard += 1) {
    const current = await headingStep(page);
    if (current === target) return;
    assert.ok(current > 0, "the wizard showed no known step");
    if (current < target) {
      await page.getByRole("button", { name: /^Continue/ }).click();
    } else {
      await page.getByRole("button", { name: /^Back/ }).click();
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`could not reach step ${target}`);
}

/** Wait until the server draft matches the screen (the wizard autosaves). */
async function waitForDraft(page, predicate) {
  const deadline = Date.now() + 20000;
  let last = null;
  while (Date.now() < deadline) {
    const response = await page.request.get(`${base}/api/onboarding`);
    const body = await response.json().catch(() => ({}));
    const business = body?.onboarding?.business;
    last = business ?? null;
    if (business && predicate(business, body.onboarding)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`the draft was not saved: ${JSON.stringify(last)}`);
}

async function signUpAndSignIn(context, email) {
  const page = await context.newPage();
  page.setDefaultTimeout(20000);

  await page.goto(`${base}/signup`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByText("Check your inbox").waitFor();

  const token = await verificationToken(email);
  await page.goto(`${base}/verify-email?token=${encodeURIComponent(token)}`);
  await page.getByText("Your email is confirmed").waitFor({ timeout: 20000 });

  await page.goto(`${base}/login`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("**/account");

  return page;
}

const browser = await chromium.launch();

for (const persona of PERSONAS) {
  const email = `wizard-${persona.id}+${Date.now()}@example.com`;
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, colorScheme: "light" });
  const page = await signUpAndSignIn(context, email);

  await step(persona.id, "the wizard opens on step 1", async () => {
    await page.goto(`${base}/onboarding`);
    await page.getByRole("heading", { name: STEP_HEADINGS[0] }).waitFor();
    assert.equal(await page.getByLabel("Country").inputValue(), "AE");
  });

  await step(persona.id, "step 1 saves the name and a changed country", async () => {
    await page.getByLabel("Business name").fill(persona.name);
    await page.getByLabel("Country").selectOption({ label: persona.country.label });
    assert.equal(await page.getByLabel("Country").inputValue(), persona.country.code);
    await page.getByRole("button", { name: /^Continue/ }).click();
    await page.getByRole("heading", { name: STEP_HEADINGS[1] }).waitFor();
  });

  await step(persona.id, "the country moved the currency, tax name and date format", async () => {
    assert.equal(await page.getByLabel("Currency").inputValue(), persona.country.currency);
    assert.match(await page.locator("#rate-name-0").inputValue(), new RegExp(persona.country.tax, "i"));
    assert.equal(await page.getByLabel("Date format").inputValue(), persona.country.dateFormat);
  });

  await step(persona.id, "step 2 continues and back returns without losing the trade", async () => {
    await page.getByRole("button", { name: /^Continue/ }).click();
    await page.getByRole("heading", { name: STEP_HEADINGS[2] }).waitFor();
    await page.getByRole("button", { name: /^Back/ }).click();
    await page.getByRole("heading", { name: STEP_HEADINGS[1] }).waitFor();
    await page.getByRole("button", { name: /^Continue/ }).click();
    await page.getByRole("heading", { name: STEP_HEADINGS[2] }).waitFor();
  });

  await step(persona.id, "step 3 applies the trade and its questions", async () => {
    // The card's accessible name is the label plus its description, so match
    // the prefix rather than the whole thing.
    await page.getByRole("button", { name: new RegExp(`^${persona.trade}`) }).click();
    await page.waitForTimeout(150);
    await persona.answers(page);
    if (persona.id === "retail") {
      assert.equal(await page.getByRole("button", { name: "Yes", exact: true }).first().getAttribute("aria-pressed"), "true");
    }
    if (persona.id === "salon") {
      assert.equal(await page.getByLabel("How many stylists or chairs?").inputValue(), "2-3");
    }
  });

  await step(persona.id, "the draft resumes in a new browser", async () => {
    // Autosave is debounced; wait for the server before closing anything.
    await waitForDraft(page, (business) => business.industry === persona.id);
    const savedState = await context.storageState();
    const reopened = await browser.newContext({ storageState: savedState, viewport: { width: 1440, height: 960 } });
    const second = await reopened.newPage();
    second.setDefaultTimeout(20000);
    await second.goto(`${base}/onboarding`);
    await second.getByRole("heading", { name: STEP_HEADINGS[2] }).waitFor({ timeout: 20000 });
    await second.getByText("Your answers are saved", { exact: false }).waitFor();
    await goToStep(second, 1);
    assert.equal(await second.getByLabel("Business name").inputValue(), persona.name);
    assert.equal(await second.getByLabel("Country").inputValue(), persona.country.code);
    await goToStep(second, 3);
    assert.equal(
      await second.getByRole("button", { name: new RegExp(`^${persona.trade}`) }).getAttribute("aria-pressed"),
      "true",
    );
    await reopened.close();
  });

  /* ---------------------------------------------------------- screenshots */
  const authState = await context.storageState();
  await mkdir(path.join(shotsRoot, persona.id), { recursive: true });
  for (const theme of THEMES) {
    for (const size of WIDTHS) {
      const shot = await browser.newContext({
        storageState: authState,
        viewport: { width: size.width, height: size.height },
        colorScheme: theme,
        reducedMotion: "reduce",
      });
      await shot.addInitScript((value) => localStorage.setItem("theme", value), theme);
      const shotPage = await shot.newPage();
      shotPage.setDefaultTimeout(25000);
      await shotPage.goto(`${base}/onboarding`, { waitUntil: "domcontentloaded" });
      // The draft may reopen on any step, so wait for a wizard heading, not step 1.
      await shotPage
        .getByRole("heading", { name: /Let's set up your business|How do you handle money and tax\?|What kind of business is this\?|Start with sample data\?|Ready to start/ })
        .first()
        .waitFor({ timeout: 25000 });
      await shotPage.evaluate(() => document.fonts.ready);
      for (let number = 1; number <= 5; number += 1) {
        await goToStep(shotPage, number);
        await shotPage.waitForTimeout(200);
        await shotPage.screenshot({
          path: path.join(shotsRoot, persona.id, `${theme}-${size.width}-step-${number}.png`),
          fullPage: true,
        });
      }
      await shot.close();
      console.log(`shot  ${persona.id} ${theme} ${size.width}: 5 wizard steps`);
    }
  }

  /* -------------------------------------------------------------- finish */
  await step(persona.id, "step 4 offers sample data and step 5 reviews the trade", async () => {
    await goToStep(page, 4);
    assert.equal(await page.getByRole("switch", { name: "Load sample data" }).getAttribute("aria-checked"), "true");
    await page.getByRole("button", { name: /^Continue/ }).click();
    await page.getByRole("heading", { name: STEP_HEADINGS[4] }).waitFor();
    const review = (await page.locator("dl").first().textContent()) ?? "";
    assert.match(review, new RegExp(persona.name));
    assert.match(review, new RegExp(persona.country.code));
    assert.match(review, /10 days/);
    await page.getByRole("button", { name: /^Back/ }).click();
    await page.getByRole("heading", { name: STEP_HEADINGS[3] }).waitFor();
    await page.getByRole("button", { name: /^Continue/ }).click();
    await page.getByRole("heading", { name: STEP_HEADINGS[4] }).waitFor();
  });

  await step(persona.id, "finishing starts the trial", async () => {
    await page.getByRole("button", { name: /Finish setup/ }).click();
    await page.getByText("Your trial has started").waitFor({ timeout: 30000 });
    await page.getByText(new RegExp(persona.name)).first().waitFor();
  });

  await step(persona.id, "the dashboard shows the checklist and marked sample data", async () => {
    await page.goto(`${base}/dashboard`);
    const panel = page.getByRole("heading", { name: "Set up your business" });
    await panel.waitFor({ timeout: 25000 });
    await page.getByText(/3 of 4 done/).waitFor();
    assert.ok(await page.getByRole("link", { name: /Add a product/ }).isVisible());
    assert.ok(await page.getByRole("link", { name: /Add a customer/ }).isVisible());
    assert.ok(await page.getByRole("link", { name: /Create an invoice/ }).isVisible());
    assert.ok(await page.getByRole("link", { name: /Invite a staff member/ }).isVisible());
    await page.getByText("You are looking at sample data.").waitFor();
  });

  await step(persona.id, "sample data is removed in one click and loaded back", async () => {
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Remove sample data" }).click();
    await page.getByRole("status").filter({ hasText: "Sample data removed" }).waitFor({ timeout: 25000 });
    await page.getByText(/0 of 4 done/).waitFor();
    await page.getByRole("button", { name: "Load sample data" }).click();
    await page.getByRole("status").filter({ hasText: "Sample data loaded" }).waitFor({ timeout: 25000 });
    await page.getByText(/3 of 4 done/).waitFor();
  });

  /* --------------------------------------------- dashboard screenshots */
  const finishedState = await context.storageState();
  for (const theme of THEMES) {
    for (const size of WIDTHS) {
      const shot = await browser.newContext({
        storageState: finishedState,
        viewport: { width: size.width, height: size.height },
        colorScheme: theme,
        reducedMotion: "reduce",
      });
      await shot.addInitScript((value) => localStorage.setItem("theme", value), theme);
      const shotPage = await shot.newPage();
      shotPage.setDefaultTimeout(25000);
      await shotPage.goto(`${base}/dashboard`, { waitUntil: "domcontentloaded" });
      await shotPage.getByRole("heading", { name: "Set up your business" }).waitFor({ timeout: 25000 });
      await shotPage.evaluate(() => document.fonts.ready);
      await shotPage.waitForTimeout(200);
      await shotPage.screenshot({
        path: path.join(shotsRoot, persona.id, `${theme}-${size.width}-dashboard.png`),
      });
      await shot.close();
    }
  }
  console.log(`shot  ${persona.id}: dashboard checklist at 6 sizes`);

  await context.close();
}

await browser.close();

// CI uploads the screenshots with this file; it makes a failure readable
// without paging through a long job log.
await mkdir(shotsRoot, { recursive: true });
const lines = [
  `onboarding wizard run: ${results.filter((row) => row.ok).length}/${results.length} steps passed`,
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
  console.log(`\n${failures} wizard step(s) failed`);
  process.exit(1);
}
console.log("\nOnboarding wizard passed for retail, pharmacy and salon");
