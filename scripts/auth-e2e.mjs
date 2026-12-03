/**
 * The complete auth journey against a real database and a running server:
 *
 *   sign up → local outbox → verify → sign in → turn on 2FA with recovery
 *   codes → sign in with a recovery code (and prove it is single-use) →
 *   sign in with a one-time code → a second device → revoke it → forgot and
 *   reset the password → lockout after repeated wrong passwords.
 *
 * It needs a server started by `bun run dev` (or the CI production server) with
 * EMAIL_PROVIDER=outbox and EMAIL_CRON_SECRET set. Values are read from
 * .env.local when present, so on a development machine the only requirement is
 * `bun run dev:db` followed by `bun run dev`.
 */
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { loadLocalEnv } from "./lib/local-env.mjs";
import { clearThrottle } from "./lib/throttle.mjs";
import { totpCode, totpCounter } from "../src/server/auth/totp.ts";

await loadLocalEnv();

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:3000";
const outbox = process.env.EMAIL_OUTBOX_DIR ?? path.join(process.cwd(), ".outbox");
const secret = process.env.EMAIL_CRON_SECRET ?? "";

if (!secret) {
  console.error("EMAIL_CRON_SECRET is required (set it or run `bun run dev:db` first).");
  process.exit(1);
}

const email = `owner+${Date.now()}@example.com`;
const password = "a-long-local-dev-password-42";
const newPassword = "another-long-local-password-77";

// The lockout step at the end locks this machine's IP: start from a clean slate
// so the journey can be re-run immediately.
await clearThrottle();

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: "light" });
const page = await context.newPage();
page.setDefaultTimeout(15000);

let failed = 0;

async function step(name, fn) {
  const started = Date.now();
  try {
    await fn();
    console.log(`PASS  ${name} (${Date.now() - started} ms)`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL  ${name}\n      ${String(error.message).split("\n")[0]}`);
  }
}

/** Ask the secret-protected worker to deliver everything queued. */
async function flush() {
  const response = await fetch(`${base}/api/email/cron`, {
    method: "POST",
    headers: { "x-email-cron-secret": secret },
  });
  assert.equal(response.status, 200, `cron answered ${response.status}, not 200`);
}

/** Newest outbox file for this address and template, returning its token. */
async function tokenFor(template) {
  await flush();
  const files = (await readdir(outbox)).filter((file) => file.endsWith(".json")).sort().reverse();
  for (const file of files) {
    const message = JSON.parse(await readFile(path.join(outbox, file), "utf8"));
    if (message.to !== email || message.template !== template) continue;
    const match = /token=([A-Za-z0-9_-]+)/.exec(message.text ?? "");
    if (match) return match[1];
  }
  throw new Error(`no ${template} message for ${email} in ${outbox}`);
}

async function signIn(page, code) {
  await page.goto(`${base}/login`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  if (code) await page.getByLabel("Authenticator code (only if 2FA is on)").fill(code);
  const submit = page.getByRole("button", { name: "Sign in", exact: true });
  await submit.waitFor();
  await submit.click();
}

async function signOut(page) {
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.waitForURL("**/login");
}

/* --------------------------------------------------------------- the journey */

await step("signup creates an account and asks for the inbox", async () => {
  await page.goto(`${base}/signup`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByText("Check your inbox").waitFor();
});

await step("the local outbox page shows the verification link", async () => {
  await flush();
  const response = await fetch(`${base}/dev/outbox`);
  if (response.status === 404) {
    console.log("      (production server: /dev/outbox is not served; reading the outbox files)");
    return;
  }
  assert.equal(response.status, 200, `/dev/outbox answered ${response.status}`);
  await page.goto(`${base}/dev/outbox`);
  await page.getByText(email).first().waitFor();
});

await step("the verification link confirms the address", async () => {
  const token = await tokenFor("verification");
  await page.goto(`${base}/verify-email?token=${encodeURIComponent(token)}`);
  await page.getByText("Your email is confirmed").waitFor({ timeout: 15000 });
});

await step("sign in reaches the account page", async () => {
  await signIn(page);
  await page.waitForURL("**/account");
  await page.getByRole("heading", { name: "Account" }).waitFor();
});

let secretValue = "";
let recoveryCodes = [];

await step("2FA setup shows ten recovery codes", async () => {
  await page.getByRole("button", { name: "Set up 2FA" }).click();
  const secretField = page.locator("p.font-mono").first();
  await secretField.waitFor();
  secretValue = (await secretField.textContent())?.trim() ?? "";
  assert.ok(secretValue.length >= 16, `secret looked wrong: ${secretValue}`);

  await page.getByLabel("Six-digit code").fill(totpCode(secretValue, totpCounter()));
  await page.getByRole("button", { name: "Turn on 2FA" }).click();
  await page.getByText("Two-factor authentication is on").waitFor();
  recoveryCodes = (await page.locator('[aria-label="Recovery codes"] li').allTextContents()).map((code) => code.trim());
  assert.equal(recoveryCodes.length, 10);
  assert.ok(recoveryCodes.every((code) => /^[A-Z]{5}[0-9]{5}$/.test(code)), "recovery codes had an unexpected shape");
});

await step("a recovery code signs in", async () => {
  await signOut(page);
  await signIn(page, recoveryCodes[0]);
  await page.waitForURL("**/account");
});

await step("the same recovery code cannot be used twice", async () => {
  await signOut(page);
  await signIn(page, recoveryCodes[0]);
  // Match the message, not `[role="alert"]`: Next's route announcer is an
  // empty alert region and would satisfy that selector immediately.
  await page.getByText(/That authenticator code is not valid/i).waitFor();
  assert.ok(page.url().includes("/login"), "a reused recovery code left the login page");
});

await step("a one-time code signs in again", async () => {
  await page.goto(`${base}/login`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByLabel("Authenticator code (only if 2FA is on)").fill(totpCode(secretValue, totpCounter()));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("**/account");
});

await step("a second device signs in and can be revoked from the first", async () => {
  const secondContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const secondPage = await secondContext.newPage();
  secondPage.setDefaultTimeout(15000);

  await secondPage.goto(`${base}/login`);
  await secondPage.getByLabel("Email").fill(email);
  await secondPage.getByLabel("Password").fill(password);
  await secondPage
    .getByLabel("Authenticator code (only if 2FA is on)")
    .fill(totpCode(secretValue, totpCounter()));
  await secondPage.getByRole("button", { name: "Sign in", exact: true }).click();
  await secondPage.waitForURL("**/account");

  await page.reload();
  await page.getByText("This device").waitFor();
  const revoke = page.getByRole("button", { name: "Revoke", exact: true }).first();
  await revoke.waitFor();
  await revoke.click();
  await page.getByText("That device has been signed out.").waitFor();

  await secondPage.reload();
  await secondPage.waitForURL("**/login");
  await secondContext.close();
});

await step("forgot password answers without revealing the account", async () => {
  await signOut(page);
  await page.goto(`${base}/forgot-password`);
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await page.getByText("If an account exists").waitFor();
});

await step("the reset link changes the password", async () => {
  const token = await tokenFor("reset");
  await page.goto(`${base}/reset-password?token=${encodeURIComponent(token)}`);
  await page.getByLabel("New password", { exact: true }).fill(newPassword);
  await page.getByLabel("Confirm new password").fill(newPassword);
  await page.getByRole("button", { name: "Save new password" }).click();
  await page.getByText("Password changed").waitFor();
});

await step("the new password plus a one-time code signs in", async () => {
  await page.goto(`${base}/login`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(newPassword);
  await page.getByLabel("Authenticator code (only if 2FA is on)").fill(totpCode(secretValue, totpCounter()));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("**/account");

  await signOut(page);
});

await step("repeated wrong passwords are locked out", async () => {
  const lockEmail = `lock+${Date.now()}@example.com`;
  await page.goto(`${base}/login`);
  await page.getByLabel("Email").fill(lockEmail);
  await page.getByLabel("Password").fill("definitely-the-wrong-password");

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const submit = page.getByRole("button", { name: "Sign in", exact: true });
    await submit.waitFor();
    await submit.click();
    await page.getByText(/Email or password is incorrect/i).waitFor();
  }

  // The sixth attempt is refused by the throttle before any password work.
  const submit = page.getByRole("button", { name: "Sign in", exact: true });
  await submit.waitFor();
  await submit.click();
  await page.getByText(/Too many attempts/i).waitFor();

  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: lockEmail, password: "definitely-the-wrong-password" }),
  });
  assert.equal(response.status, 429, `locked API login answered ${response.status}`);
  assert.ok(Number(response.headers.get("retry-after")) > 0, "429 had no Retry-After header");
});

await browser.close();

if (failed > 0) {
  console.log(`\n${failed} auth step(s) failed`);
  process.exit(1);
}
console.log("\nAuth journey passed");
