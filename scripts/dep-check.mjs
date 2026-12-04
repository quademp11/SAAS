/**
 * Keep development-only tooling out of the runtime image.
 *
 * `embedded-postgres` downloads a database server, Playwright downloads a
 * browser, and axe is a test harness: none of them belong in the container the
 * app runs from. This checks the classification here and the Dockerfile's
 * runtime stage, so a dependency moved to the wrong section fails the build
 * before anyone ships it.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";

const DEV_ONLY = ["embedded-postgres", "playwright", "@axe-core/playwright"];

const pkg = JSON.parse(await readFile(path.join(process.cwd(), "package.json"), "utf8"));
const problems = [];

for (const name of DEV_ONLY) {
  if (!(name in (pkg.devDependencies ?? {}))) problems.push(`${name} must be a devDependency`);
  if (name in (pkg.dependencies ?? {})) problems.push(`${name} must not be a runtime dependency`);
}

const dockerfile = await readFile(path.join(process.cwd(), "Dockerfile"), "utf8");
const runStage = dockerfile.slice(dockerfile.lastIndexOf("AS run"));
if (!/FROM oven\/bun:1 AS prod-deps/.test(dockerfile)) {
  problems.push("Dockerfile has no production-only dependency stage");
}
if (!/COPY --from=prod-deps \/app\/node_modules/.test(runStage)) {
  problems.push("Dockerfile's runtime stage does not copy node_modules from prod-deps");
}
if (!/for pkg in embedded-postgres playwright/.test(runStage)) {
  problems.push("Dockerfile's runtime stage does not check for dev dependencies");
}

if (problems.length > 0) {
  console.error("\nDependency check failed:\n");
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error("");
  process.exit(1);
}

console.log("dep check: dev-only tooling stays out of the production image.");
