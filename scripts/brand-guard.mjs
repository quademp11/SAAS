/**
 * Brand guard — fails the build when the brand name is hard-coded outside
 * src/lib/brand.ts and docs/.
 *
 * The name is never written in this file either: it is imported from the
 * config, so the guard cannot accidentally exempt itself. Run directly with
 * `bun run test:brand`; `bun run build` runs it first.
 */

import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { brand } from "../src/lib/brand.ts";

const root = process.cwd();
const CONFIG = "src/lib/brand.ts";

const skipDirs = new Set([
  "node_modules",
  ".git",
  ".next",
  // Local generated state: rendered email messages and the development
  // database cluster. Both are gitignored, and neither is source.
  ".outbox",
  ".devdb",
  ".playwright-browsers",
  ".logs",
  "docs",
  "coverage",
  "tmp",
  "scratch",
  "out",
  "dist",
  "build",
  ".turbo",
  ".vercel",
]);

/** Root-level documentation, not application code. */
const skipFiles = new Set(["README.md", "bun.lock", "bun.lockb", "package-lock.json", "pnpm-lock.yaml", "yarn.lock"]);

const skipExtensions = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".ico",
  ".pdf",
  ".woff",
  ".woff2",
  ".ttf",
  ".zip",
  ".mp4",
  ".webm",
  ".db",
  ".sqlite",
  ".sqlite3",
]);

const problems = [];

/* 1. The config must actually define everything a rename has to change. */
const required = {
  name: brand.name,
  legalName: brand.legalName,
  tagline: brand.tagline,
  domain: brand.domain,
  supportEmail: brand.supportEmail,
  emailFrom: brand.emailFrom,
};
for (const [key, value] of Object.entries(required)) {
  if (!String(value ?? "").trim()) problems.push(`brand.${key} is empty in ${CONFIG}`);
}
if (!brand.logo?.placeholder) problems.push(`brand.logo.placeholder is empty in ${CONFIG}`);
if (!brand.colors?.accent || !brand.colors?.accentSoft) problems.push(`brand.colors is incomplete in ${CONFIG}`);
for (const [key, value] of Object.entries(brand.urls ?? {})) {
  if (!String(value ?? "").trim()) problems.push(`brand.urls.${key} is empty in ${CONFIG}`);
}
if (brand.domain.includes("://")) problems.push(`brand.domain must be a host without a scheme, got "${brand.domain}"`);

/* 2. Values must really come from the environment, not only from defaults. */
try {
  const probe = 'import("./src/lib/brand.ts").then((m) => console.log(m.brand.domain + "|" + m.brand.supportEmail))';
  const output = execFileSync(process.execPath, ["-e", probe], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      NEXT_PUBLIC_BRAND_DOMAIN: "rebrand-check.test",
      NEXT_PUBLIC_SUPPORT_EMAIL: "support@rebrand-check.test",
    },
  }).trim();
  if (output !== "rebrand-check.test|support@rebrand-check.test") {
    problems.push(
      `environment override is not applied by ${CONFIG}: expected "rebrand-check.test|support@rebrand-check.test", got "${output}"`,
    );
  }
} catch (error) {
  problems.push(`could not run the environment-override check: ${error.message}`);
}

/* 3. The name may appear only in the config and in docs/. */
const needle = brand.name.toLowerCase();

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!skipDirs.has(entry.name)) await walk(full);
      continue;
    }
    if (!entry.isFile()) continue;

    const relative = path.relative(root, full).split(path.sep).join("/");
    if (relative === CONFIG) continue;
    // An env file holds deployed values, not source. Reading it could also
    // print a secret line into the build log.
    if (entry.name.startsWith(".env")) continue;
    if (skipFiles.has(entry.name)) continue;
    if (skipExtensions.has(path.extname(entry.name).toLowerCase())) continue;

    const buffer = await readFile(full);
    if (buffer.includes(0)) continue; // binary
    const text = buffer.toString("utf8");
    if (!text.toLowerCase().includes(needle)) continue;

    text.split(/\r?\n/).forEach((line, index) => {
      if (line.toLowerCase().includes(needle)) {
        problems.push(`${relative}:${index + 1}  ${line.trim().slice(0, 140)}`);
      }
    });
  }
}

await walk(root);

if (problems.length > 0) {
  console.error(`\nBrand guard failed — "${brand.name}" must be read from ${CONFIG}, never written out.\n`);
  for (const problem of problems) console.error(`  ${problem}`);
  console.error("\nFix: use `brand` or `t()` from src/lib/brand.ts, or move the reference into docs/.\n");
  process.exit(1);
}

console.log(`brand guard: "${brand.name}" is defined only in ${CONFIG}; environment overrides applied.`);
