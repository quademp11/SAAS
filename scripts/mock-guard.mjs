#!/usr/bin/env bun
/**
 * Fail the build if a screen links to a known sample id or imports the old
 * Phase 0 mock data. Screens must read the API; an id like `c-1042` opens a
 * page that does not exist for a real business, and that is not a product.
 */

import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SRC = join(ROOT, "src");

/** Ids and numbers that only exist in the deleted mock dataset. */
const FORBIDDEN = [
  { pattern: /\bc-10\d{2}\b/, why: "sample customer id" },
  { pattern: /\bINV-2026-0\d{3}\b/, why: "sample invoice number" },
  { pattern: /from\s+["']@\/lib\/data["']/, why: "Phase 0 mock data import" },
  { pattern: /\bMarwa Trading\b/, why: "sample business name" },
];

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (["node_modules", ".next", ".devdb"].includes(entry.name)) continue;
      yield* walk(path);
    } else if (/\.(tsx?|jsx?)$/.test(entry.name)) {
      yield path;
    }
  }
}

const hits = [];
for await (const file of walk(SRC)) {
  const text = await readFile(file, "utf8");
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    if (line.trimStart().startsWith("*") || line.trimStart().startsWith("//")) return;
    for (const rule of FORBIDDEN) {
      if (rule.pattern.test(line)) {
        hits.push(`${relative(ROOT, file)}:${index + 1}  ${rule.why}: ${line.trim().slice(0, 110)}`);
      }
    }
  });
}

if (hits.length > 0) {
  console.error("Mock data found in the product:");
  for (const hit of hits) console.error(`  ${hit}`);
  console.error("\nRead the API, or show an empty state. Do not ship sample ids.");
  process.exit(1);
}

console.log("mock-guard: no sample ids or mock imports in src/");
