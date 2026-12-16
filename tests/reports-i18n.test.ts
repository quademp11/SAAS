import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { messages } from "../src/lib/i18n";

const root = path.join(import.meta.dir, "..");

function keysUsedIn(relativePath: string): string[] {
  const source = readFileSync(path.join(root, relativePath), "utf8");
  const keys = new Set<string>();
  for (const match of source.matchAll(/\btText?\(\s*"([^"]+)"/g)) keys.add(match[1]!);
  return [...keys];
}

const REPORT_IDS = [
  "sales_summary",
  "receivables_ageing",
  "profit_loss",
  "expense_summary",
  "tax_summary",
  "account_balances",
  "overdue_invoices",
];
const PRESETS = [
  "today",
  "yesterday",
  "this_week",
  "this_month",
  "last_month",
  "this_quarter",
  "fiscal_year_to_date",
  "custom",
];
const DOC_KINDS = ["invoice", "credit_note", "opening_balance"];

describe("report and dashboard translations", () => {
  test("every literal translation key used by the new screens exists", () => {
    const known = messages as Record<string, string>;
    for (const file of [
      "src/components/report-screen.tsx",
      "src/components/live-dashboard.tsx",
      "src/components/app-shell.tsx",
    ]) {
      for (const key of keysUsedIn(file)) {
        expect(known[key], `${file} uses missing key ${key}`).toBeString();
      }
    }
  });

  test("every report name, period preset and drill-down document kind has a key", () => {
    const known = messages as Record<string, string>;
    for (const id of REPORT_IDS) {
      expect(known[`reports.nav.${id}`], `missing reports.nav.${id}`).toBeString();
    }
    for (const preset of PRESETS) {
      expect(known[`reports.preset.${preset}`], `missing reports.preset.${preset}`).toBeString();
    }
    for (const kind of DOC_KINDS) {
      expect(known[`reports.doc.${kind}`], `missing reports.doc.${kind}`).toBeString();
    }
    for (const key of [
      "reports.exportExcel",
      "reports.exportPdf",
      "reports.drill.title",
      "reports.saved.title",
      "dashboard.metrics.todaySales",
      "dashboard.jobWarning",
      "dashboard.restricted",
    ]) {
      expect(known[key], `missing ${key}`).toBeString();
    }
  });
});
