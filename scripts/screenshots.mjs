import { chromium } from "playwright";
import fs from "node:fs/promises";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:3000";
const only = process.argv[2];

const screens = [
  { name: "dashboard", path: "/dashboard" },
  { name: "invoice-creation", path: "/sales/new" },
  { name: "customer-ledger", path: "/customers/c-1042" },
  { name: "inventory", path: "/inventory" },
  { name: "report", path: "/reports" },
  {
    name: "onboarding",
    path: "/onboarding",
    after: async (page) => {
      await page.getByRole("button", { name: /^Continue/ }).click();
      await page.waitForTimeout(280);
    },
  },
  { name: "pricing", path: "/pricing" },
  { name: "admin-plans", path: "/admin/plans" },
  { name: "design-system", path: "/design" },
];

const widths = [
  { width: 390, height: 844 },
  { width: 820, height: 1180 },
  { width: 1440, height: 960 },
];

const themes = ["light", "dark"];

const browser = await chromium.launch();
let count = 0;

for (const theme of themes) {
  for (const size of widths) {
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: 1,
      reducedMotion: "reduce",
      colorScheme: theme,
    });
    await context.addInitScript((value) => {
      localStorage.setItem("theme", value);
      localStorage.setItem("brand", "a");
    }, theme);

    for (const screen of screens) {
      if (only && screen.name !== only) continue;
      const page = await context.newPage();
      await page.goto(base + screen.path, { waitUntil: "domcontentloaded", timeout: 90000 });
      await page.waitForSelector("main, header", { timeout: 30000 });
      await page.evaluate(() => document.fonts.ready);
      if (screen.after) await screen.after(page);
      // Fixed chrome (sidebar, mobile tabs) otherwise repeats mid-page in a full-page capture.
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
      await page.waitForTimeout(250);
      const dir = `docs/screenshots/${theme}`;
      await fs.mkdir(dir, { recursive: true });
      await page.screenshot({ path: `${dir}/${screen.name}-${size.width}.png`, fullPage: true });
      console.log(`captured ${theme} ${size.width} ${screen.name}`);
      count += 1;
      await page.close();
    }
    await context.close();
  }
}

await browser.close();
console.log(`done: ${count} screenshots`);
