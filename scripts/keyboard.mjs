import fs from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:3100";

const screens = [
  ["dashboard", "/dashboard"],
  ["invoice-creation", "/sales/new"],
  ["customer-ledger", "/customers/c-1042"],
  ["customers", "/customers"],
  ["products", "/products"],
  ["suppliers", "/suppliers"],
  ["import", "/import"],
  ["inventory", "/inventory"],
  ["report", "/reports"],
  ["onboarding", "/onboarding"],
  ["pricing", "/pricing"],
  ["design-system", "/design"],
  ["auth-signup", "/signup"],
  ["auth-login", "/login"],
  ["auth-forgot-password", "/forgot-password"],
  ["auth-verify-email", "/verify-email"],
  ["auth-reset-password", "/reset-password"],
];

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, colorScheme: "light" });
const page = await context.newPage();
page.setDefaultTimeout(15000);

const report = [];

for (const [name, path] of screens) {
  await page.goto(base + path, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("main, header");
  await page.evaluate(() => window.scrollTo(0, 0));

  const sequence = [];
  const seen = new Set();
  let repeatedEarly = false;

  for (let step = 1; step <= 45; step += 1) {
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
      const el = document.activeElement;
      if (!el || el === document.body) return { tag: "body", name: "" };
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const text = (el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 60);
      return {
        tag: el.tagName.toLowerCase(),
        name: el.getAttribute("aria-label") || text || el.getAttribute("placeholder") || el.getAttribute("href") || "(no name)",
        indicator:
          (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) ||
          style.boxShadow !== "none",
        inViewport: rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight,
        tabindex: el.getAttribute("tabindex"),
      };
    });
    if (info.tag === "body") break;
    sequence.push({ step, ...info });
    seen.add(`${info.tag}|${info.name}`);
    if (step > 12 && seen.size <= 3) repeatedEarly = true;
  }

  const positives = await page.evaluate(() =>
    [...document.querySelectorAll("[tabindex]")]
      .map((element) => Number(element.getAttribute("tabindex")))
      .filter((value) => value > 0),
  );

  const first = sequence[0];
  report.push({
    screen: name,
    path,
    steps: sequence.length,
    unique: seen.size,
    repeatedEarly,
    skipsToContentFirst: first ? /skip to content/i.test(first.name) : false,
    positiveTabindex: positives.length,
    missingIndicator: sequence.filter((item) => !item.indicator).map((item) => `${item.tag} · ${item.name}`),
    offscreen: sequence.filter((item) => !item.inViewport).map((item) => `${item.tag} · ${item.name}`),
    sequence: sequence.map((item) => `${item.tag} · ${item.name}`),
  });
}

/* Modal check: does Tab stay inside an open sheet, and does Escape return focus? */
await page.goto(`${base}/sales/new`, { waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: "Add item", exact: true }).click();
await page.getByPlaceholder("Product name or SKU").waitFor();

let escaped = null;
for (let step = 1; step <= 12; step += 1) {
  await page.keyboard.press("Tab");
  const inside = await page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"], [aria-modal="true"]');
    return dialog ? dialog.contains(document.activeElement) : null;
  });
  if (inside === false) {
    escaped = step;
    break;
  }
}

await page.keyboard.press("Escape");
await page.waitForTimeout(250);
const dialogClosed = await page.evaluate(() => !document.querySelector('[role="dialog"]'));
const focusAfterEscape = await page.evaluate(() => {
  const el = document.activeElement;
  return el ? `${el.tagName.toLowerCase()} · ${el.getAttribute("aria-label") || (el.innerText || "").trim().slice(0, 40)}` : "none";
});

await browser.close();

const modal = { escapedAtStep: escaped, closedOnEscape: dialogClosed, focusAfterEscape };

await fs.mkdir("docs/a11y", { recursive: true });
await fs.writeFile("docs/a11y/keyboard.json", JSON.stringify({ screens: report, modal }, null, 2));

let problems = 0;
for (const screen of report) {
  const flags = [
    screen.steps < 5 ? `only ${screen.steps} stops` : null,
    screen.repeatedEarly ? "focus cycling in ≤3 elements" : null,
    screen.positiveTabindex ? `${screen.positiveTabindex} positive tabindex` : null,
    screen.missingIndicator.length ? `${screen.missingIndicator.length} without visible ring` : null,
    screen.offscreen.length ? `${screen.offscreen.length} focused off-screen` : null,
  ].filter(Boolean);
  problems += flags.length;
  console.log(`${flags.length ? "FLAG" : "OK  "}  ${screen.screen}: ${screen.steps} stops, ${screen.unique} unique ${flags.length ? "— " + flags.join("; ") : ""}`);
  if (screen.missingIndicator.length) console.log(`      no ring: ${screen.missingIndicator.slice(0, 4).join(" | ")}`);
}

console.log(`\nskip link first: ${report.filter((screen) => screen.skipsToContentFirst).length}/${report.length} screens`);
console.log(`modal: focus ${escaped ? `escaped at tab ${escaped}` : "stayed inside"}; Escape closed: ${dialogClosed}; focus after Escape: ${focusAfterEscape}`);
console.log(`flags: ${problems + (modal.escapedAtStep ? 1 : 0) + (dialogClosed ? 0 : 1)}`);
