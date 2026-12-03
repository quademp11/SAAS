/**
 * Accessibility and keyboard audit of /account while signed in.
 *
 * The general audit (scripts/a11y.mjs) cannot cover /account because it
 * redirects to /login without a session. This script creates one verified
 * account through the UI, signs in, then runs axe at three widths and both
 * themes and a Tab pass on the real page.
 *
 *   bun run dev:db && bun run dev      # in two terminals
 *   bun run test:a11y:account
 */
import { readdir, readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright";
import { loadLocalEnv } from "./lib/local-env.mjs";
import { clearThrottle } from "./lib/throttle.mjs";

await loadLocalEnv();
await clearThrottle();

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:3000";
const outbox = process.env.EMAIL_OUTBOX_DIR ?? path.join(process.cwd(), ".outbox");
const secret = process.env.EMAIL_CRON_SECRET ?? "";

if (!secret) {
  console.error("EMAIL_CRON_SECRET is required (set it or run `bun run dev:db` first).");
  process.exit(1);
}

const email = `a11y+${Date.now()}@example.com`;
const password = "a-long-local-dev-password-42";

async function flush() {
  const response = await fetch(`${base}/api/email/cron`, {
    method: "POST",
    headers: { "x-email-cron-secret": secret },
  });
  if (response.status !== 200) throw new Error(`email cron answered ${response.status}`);
}

async function verificationToken() {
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

const browser = await chromium.launch();

/* Sign up, verify and sign in once; reuse that session for every audit run. */
const signInContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
const signInPage = await signInContext.newPage();
signInPage.setDefaultTimeout(15000);

await signInPage.goto(`${base}/signup`);
await signInPage.getByLabel("Email").fill(email);
await signInPage.getByLabel("Password").fill(password);
await signInPage.getByRole("button", { name: "Create account" }).click();
await signInPage.getByText("Check your inbox").waitFor();

const token = await verificationToken();
await signInPage.goto(`${base}/verify-email?token=${encodeURIComponent(token)}`);
await signInPage.getByText("Your email is confirmed").waitFor();

await signInPage.goto(`${base}/login`);
await signInPage.getByLabel("Email").fill(email);
await signInPage.getByLabel("Password").fill(password);
await signInPage.getByRole("button", { name: "Sign in", exact: true }).click();
await signInPage.waitForURL("**/account");
await signInPage.getByText("This device").waitFor();

// Give the account one business so the business switcher is on the page too.
const created = await signInPage.request.post(`${base}/api/businesses`, {
  data: { name: "Audit Trading", currency: "AED", country: "AE" },
});
if (!created.ok()) throw new Error(`creating a business for the audit answered ${created.status()}`);
await signInPage.reload();
await signInPage.getByText("This device").waitFor();

const storageState = await signInContext.storageState();
await signInContext.close();

/* -------------------------------------------------------------------- axe */

const findings = [];
let runs = 0;

for (const theme of ["light", "dark"]) {
  for (const width of [390, 820, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 960 },
      colorScheme: theme,
      reducedMotion: "reduce",
      storageState,
    });
    await context.addInitScript((value) => localStorage.setItem("theme", value), theme);
    const page = await context.newPage();
    await page.goto(`${base}/account`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByText("Where you are signed in").waitFor();
    await page.getByText("This device").waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(200);

    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();

    runs += 1;
    for (const violation of results.violations) {
      findings.push({
        theme,
        width,
        id: violation.id,
        impact: violation.impact,
        help: violation.help,
        nodes: violation.nodes.length,
        targets: violation.nodes.slice(0, 3).map((node) => node.target.join(" ")),
        sample: violation.nodes[0]?.failureSummary?.replace(/\n/g, " ").slice(0, 320) ?? "",
      });
    }
    await page.close();
    await context.close();
  }
}

/* --------------------------------------------------------------- keyboard */

const keyboardContext = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  colorScheme: "light",
  storageState,
});
const page = await keyboardContext.newPage();
page.setDefaultTimeout(15000);
await page.goto(`${base}/account`, { waitUntil: "domcontentloaded" });
await page.getByText("This device").waitFor();
await page.evaluate(() => window.scrollTo(0, 0));

const sequence = [];
let repeatedEarly = false;
const seen = new Set();

for (let stepNumber = 1; stepNumber <= 45; stepNumber += 1) {
  await page.keyboard.press("Tab");
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        let lastY = window.scrollY;
        let stable = 0;
        const tick = () => {
          if (window.scrollY === lastY) stable += 1;
          else {
            stable = 0;
            lastY = window.scrollY;
          }
          if (stable > 2) resolve();
          else setTimeout(tick, 30);
        };
        tick();
        setTimeout(resolve, 500);
      }),
  );
  const info = await page.evaluate(() => {
    const element = document.activeElement;
    if (!element || element === document.body) return { tag: "body", name: "" };
    // The Next dev-tools overlay is not part of the app.
    if (element.tagName.toLowerCase() === "nextjs-portal") return { tag: "devtools", name: "" };
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    const text = (element.innerText || "").trim().replace(/\s+/g, " ").slice(0, 60);
    return {
      tag: element.tagName.toLowerCase(),
      name:
        element.getAttribute("aria-label") ||
        text ||
        element.getAttribute("placeholder") ||
        element.getAttribute("href") ||
        "(no name)",
      indicator:
        (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== "none",
      inViewport: rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight,
    };
  });
  if (info.tag === "body") break;
  if (info.tag === "devtools") continue;
  sequence.push(info);
  seen.add(`${info.tag}|${info.name}`);
  if (stepNumber > 12 && seen.size <= 3) repeatedEarly = true;
}

const positiveTabindex = await page.evaluate(() =>
  [...document.querySelectorAll("[tabindex]")]
    .map((element) => Number(element.getAttribute("tabindex")))
    .filter((value) => value > 0),
);

await browser.close();

const keyboard = {
  screen: "account",
  path: "/account",
  steps: sequence.length,
  unique: seen.size,
  repeatedEarly,
  positiveTabindex: positiveTabindex.length,
  skipsToContentFirst: sequence[0] ? /skip to content/i.test(sequence[0].name) : false,
  missingIndicator: sequence.filter((item) => !item.indicator).map((item) => `${item.tag} · ${item.name}`),
  offscreen: sequence.filter((item) => !item.inViewport).map((item) => `${item.tag} · ${item.name}`),
  sequence: sequence.map((item) => `${item.tag} · ${item.name}`),
};

const keyboardFlags = [
  keyboard.steps < 5 ? `only ${keyboard.steps} stops` : null,
  keyboard.repeatedEarly ? "focus cycling in ≤3 elements" : null,
  keyboard.positiveTabindex ? `${keyboard.positiveTabindex} positive tabindex` : null,
  keyboard.missingIndicator.length ? `${keyboard.missingIndicator.length} without visible ring` : null,
  keyboard.offscreen.length ? `${keyboard.offscreen.length} focused off-screen` : null,
].filter(Boolean);

await mkdir("docs/a11y", { recursive: true });
await writeFile("docs/a11y/account.json", JSON.stringify({ axe: { runs, findings }, keyboard }, null, 2));

console.log(`axe: ${runs} runs (2 themes × 3 widths), ${findings.length} finding(s)`);
for (const finding of findings) {
  console.log(`  ${finding.id} (${finding.impact}) at ${finding.width}/${finding.theme}: ${finding.help}`);
  console.log(`    e.g. ${finding.targets[0] ?? ""}`);
  console.log(`    ${finding.sample}`);
}
console.log(`\nkeyboard: ${keyboard.steps} stops, ${keyboard.unique} unique — ${keyboardFlags.length ? keyboardFlags.join("; ") : "no flags"}`);
if (keyboard.missingIndicator.length) console.log(`  no ring: ${keyboard.missingIndicator.slice(0, 6).join(" | ")}`);
console.log(`  skip link first: ${keyboard.skipsToContentFirst ? "yes" : "no"}`);
console.log(`  sequence: ${keyboard.sequence.join(" → ")}`);
console.log("\nreport: docs/a11y/account.json");

process.exit(findings.length === 0 ? 0 : 1);
