import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs/promises";
import { BASE, buildSession } from "./harness.mjs";

const base = BASE;

/** Signed-in screens, with a real customer id from the harness. */
const appScreens = (customerId) => [
  ["dashboard", "/dashboard"],
  ["invoice-creation", "/sales/new"],
  ["customer-ledger", `/customers/${customerId}`],
  ["customers", "/customers"],
  ["products", "/products"],
  ["suppliers", "/suppliers"],
  ["import", "/import"],
  ["onboarding", "/onboarding"],
  ["pricing", "/pricing"],
];

const publicScreens = [
  ["auth-signup", "/signup"],
  ["auth-login", "/login"],
  ["auth-forgot-password", "/forgot-password"],
  ["auth-verify-email", "/verify-email"],
  ["auth-reset-password", "/reset-password"],
];

const runs = [];
for (const theme of ["light", "dark"]) {
  for (const width of [390, 820, 1440]) {
    runs.push({ theme, width });
  }
}

const browser = await chromium.launch();
const findings = [];
const session = await buildSession(browser, { viewport: { width: 1024, height: 900 } });
const screens = appScreens(session.customerId);

for (const run of runs) {
  const context = session.context;
  await context.addInitScript((theme) => localStorage.setItem("theme", theme), run.theme);

  for (const [name, path] of [...screens, ...publicScreens]) {
    const page = await context.newPage();
    await page.goto(base + path, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForSelector("main, header", { timeout: 30000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(150);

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
        nodes: violation.nodes.length,
        targets: violation.nodes.slice(0, 3).map((node) => node.target.join(" ")),
        sample: violation.nodes[0]?.failureSummary?.replace(/\n/g, " ").slice(0, 320) ?? "",
      });
    }
    await page.close();
  }
}

await session.context.close();
await browser.close();

await fs.mkdir("docs/a11y", { recursive: true });
await fs.writeFile("docs/a11y/report.json", JSON.stringify(findings, null, 2));

const byRule = new Map();
for (const finding of findings) {
  const key = `${finding.id} (${finding.impact})`;
  const entry = byRule.get(key) ?? { count: 0, nodes: 0, screens: new Set(), help: finding.help };
  entry.count += 1;
  entry.nodes += finding.nodes;
  entry.screens.add(`${finding.screen}/${finding.theme}/${finding.width}`);
  byRule.set(key, entry);
}

console.log(`runs: ${runs.length * screens.length}, findings: ${findings.length}\n`);
for (const [key, entry] of [...byRule.entries()].sort((a, b) => b[1].nodes - a[1].nodes)) {
  console.log(`${key} — ${entry.count} page-hits, ${entry.nodes} nodes`);
  console.log(`  ${entry.help}`);
  const examples = [...entry.screens].slice(0, 4).join(", ");
  console.log(`  e.g. ${examples}`);
  const sample = findings.find((f) => `${f.id} (${f.impact})` === key);
  if (sample) console.log(`  first: ${sample.sample}\n`);
}
