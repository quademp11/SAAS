/**
 * Click-through of the real auth journey against a running server and a real
 * database: sign up → read the verification link from the local outbox → verify
 * → sign in → sign out → forgot password → reset → sign in again.
 *
 * It needs the server to be running with EMAIL_PROVIDER=outbox, the same
 * EMAIL_OUTBOX_DIR this script reads, and EMAIL_CRON_SECRET set on both sides.
 */
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:3100";
const outbox = process.env.EMAIL_OUTBOX_DIR ?? "/tmp/outbox";
const secret = process.env.EMAIL_CRON_SECRET ?? "";

const email = `owner+${Date.now()}@example.com`;
const password = "a-long-local-dev-password-42";
const newPassword = "another-long-local-password-77";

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

await step("signup creates an account and asks for the inbox", async () => {
  await page.goto(`${base}/signup`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByText("Check your inbox").waitFor();
});

await step("the verification link confirms the address", async () => {
  const token = await tokenFor("verification");
  await page.goto(`${base}/verify-email?token=${encodeURIComponent(token)}`);
  await page.getByText("Your email is confirmed").waitFor({ timeout: 15000 });
});

await step("sign in reaches the account page", async () => {
  await page.goto(`${base}/login`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/account");
  await page.getByRole("heading", { name: "Account" }).waitFor();
});

await step("the account page lists this device and can sign out", async () => {
  await page.getByText("This device").waitFor();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/login");
});

await step("forgot password answers without revealing the account", async () => {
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

await step("the new password signs in", async () => {
  await page.goto(`${base}/login`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(newPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/account");
});

await browser.close();

if (failed > 0) {
  console.log(`\n${failed} auth step(s) failed`);
  process.exit(1);
}
console.log("\nAuth journey passed");
