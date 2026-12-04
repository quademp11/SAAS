/**
 * Accessibility scan of the admin app with axe, light and dark, three widths.
 *
 *   ADMIN_BASE=http://127.0.0.1:3200 \
 *   ADMIN_TEST_EMAIL=... ADMIN_TEST_PASSWORD=... ADMIN_TEST_TOTP_SECRET=... \
 *   bun run test:a11y
 *
 * Without credentials only the login screen is scanned and the report says the
 * signed-in screens were skipped; it never claims they passed.
 */

import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs/promises";
import { totpCode, totpCounter } from "../../src/server/auth/totp.ts";

const base = process.env.ADMIN_BASE ?? "http://127.0.0.1:3200";
const email = process.env.ADMIN_TEST_EMAIL;
const password = process.env.ADMIN_TEST_PASSWORD;
const secret = process.env.ADMIN_TEST_TOTP_SECRET;
const signedIn = Boolean(email && password && secret);

const screens = signedIn
  ? [
      ["settings", "/settings"],
      ["setting-detail", "/settings/brand.app_url"],
      ["checks", "/checks"],
      ["go-live", "/go-live"],
    ]
  : [["login", "/login"]];

const runs = [];
for (const theme of ["light", "dark"]) {
  for (const width of [390, 820, 1440]) runs.push({ theme, width });
}

const browser = await chromium.launch();
const findings = [];
let skipped = null;

for (const run of runs) {
  const context = await browser.newContext({
    viewport: { width: run.width, height: run.width === 390 ? 844 : 960 },
    colorScheme: run.theme,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);

  if (signedIn && screens[0][0] !== "login") {
    await page.goto(`${base}/login`, { waitUntil: "domcontentloaded" });
    await page.fill("#email", email);
    await page.fill("#password", password);
    await page.fill("#totp", totpCode(secret, totpCounter()));
    await page.click("button[type=submit]");
    await page.waitForURL(/\/settings/, { timeout: 20000 });
  }

  for (const [name, path] of screens) {
    await page.goto(base + path, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("main, form", { timeout: 20000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(120);

    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    for (const violation of results.violations) {
      findings.push({
        screen: name,
        theme: run.theme,
        width: run.width,
        id: violation.id,
        impact: violation.impact,
        help: violation.help,
        nodes: violation.nodes.slice(0, 3).map((node) => node.target.join(" ")),
      });
    }
  }
  await context.close();
}

if (!signedIn) skipped = "signed-in screens were not scanned: set ADMIN_TEST_EMAIL, ADMIN_TEST_PASSWORD and ADMIN_TEST_TOTP_SECRET";

await browser.close();
await fs.mkdir("docs", { recursive: true });
await fs.writeFile("docs/a11y.json", JSON.stringify({ runs: runs.length * screens.length, skipped, findings }, null, 2));

const byKey = new Map();
for (const finding of findings) {
  const key = `${finding.screen}: ${finding.id} (${finding.impact})`;
  byKey.set(key, (byKey.get(key) ?? 0) + 1);
}
for (const [key, count] of byKey) console.log(`${count}× ${key}`);
if (skipped) console.log(skipped);
console.log(`\nruns: ${runs.length * screens.length}, findings: ${findings.length}\n`);

const serious = findings.filter((finding) => finding.impact === "serious" || finding.impact === "critical");
if (serious.length > 0) process.exitCode = 1;
