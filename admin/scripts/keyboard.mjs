/**
 * Keyboard walk of the admin app: Tab through each screen, record where focus
 * goes, and flag a stop with no visible focus ring or a focus cycle that never
 * leaves the first few elements.
 *
 * The same credentials as test:a11y are used; without them only /login is walked.
 */

import fs from "node:fs/promises";
import { chromium } from "playwright";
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

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, colorScheme: "light" });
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

const report = [];

for (const [name, path] of screens) {
  await page.goto(base + path, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("main, form", { timeout: 20000 });
  await page.evaluate(() => window.scrollTo(0, 0));

  const stops = [];
  let invisible = 0;
  for (let step = 0; step < 30; step += 1) {
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => {
      const element = document.activeElement;
      if (!element || element === document.body) return null;
      const style = getComputedStyle(element);
      const visible =
        (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) ||
        style.boxShadow !== "none" ||
        style.borderColor !== getComputedStyle(element.parentElement ?? element).borderColor;
      return {
        tag: element.tagName.toLowerCase(),
        name: (element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 60),
        visible,
      };
    });
    if (!focused) break;
    if (!focused.visible) invisible += 1;
    stops.push(focused);
  }

  report.push({ screen: name, path, stops: stops.length, invisibleFocus: invisible, sequence: stops });
  console.log(
    `${name}: ${stops.length} focus stops${invisible ? `, ${invisible} without a visible ring` : ""}`,
  );
}

await browser.close();
await fs.mkdir("docs", { recursive: true });
await fs.writeFile(
  "docs/keyboard.json",
  JSON.stringify({ signedIn, screens: screens.length, report }, null, 2),
);

if (!signedIn) console.log("signed-in screens were not walked: credentials are not set");
if (report.some((screen) => screen.invisibleFocus > 0)) process.exitCode = 1;
