"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revokeSession } from "@/lib/auth";
import { checkSender, checkUrls, providerCredentialCheck, sendTestEmail } from "@/lib/checks";
import { actorFor, requireAdmin, sessionCookieName } from "@/lib/session";
import { publish, rollback } from "@/lib/settings";
import { isSettingKey } from "../../src/server/settings/registry";

function fail(path: string, message: string): never {
  redirect(`${path}?error=${encodeURIComponent(message)}`);
}

export async function logoutAction() {
  const session = await requireAdmin();
  await revokeSession(session.tokenHash);
  const store = await cookies();
  store.delete(sessionCookieName());
  redirect("/login");
}

export async function publishAction(formData: FormData) {
  const session = await requireAdmin();
  const key = String(formData.get("key") ?? "");
  if (!isSettingKey(key)) fail("/settings", "Unknown setting");
  const path = `/settings/${key}`;
  const reason = String(formData.get("reason") ?? "").trim();
  if (reason.length < 5) fail(path, "A reason of at least 5 characters is required");

  // Keep redirect outside the try: redirect() throws, and a catch would swallow it.
  let published: number;
  try {
    const result = await publish(actorFor(session), {
      key,
      raw: String(formData.get("value") ?? "").trim(),
      reason,
      confirm: formData.get("confirm") === "on",
    });
    published = result.version;
  } catch (error) {
    return fail(path, error instanceof Error ? error.message : "The setting was not published");
  }
  redirect(`${path}?published=${published}`);
}

export async function rollbackAction(formData: FormData) {
  const session = await requireAdmin();
  const key = String(formData.get("key") ?? "");
  if (!isSettingKey(key)) fail("/settings", "Unknown setting");
  const toVersion = Number(formData.get("toVersion"));
  if (!Number.isInteger(toVersion) || toVersion < 1) fail(`/settings/${key}`, "Pick a version to roll back to");

  let rolledBack: number;
  try {
    const result = await rollback(actorFor(session), key, toVersion);
    rolledBack = result.version;
  } catch (error) {
    return fail(`/settings/${key}`, error instanceof Error ? error.message : "The rollback did not happen");
  }
  redirect(`/settings/${key}?rolledBack=${rolledBack}`);
}

export async function checkUrlsAction() {
  const session = await requireAdmin();
  const outcome = await checkUrls(actorFor(session));
  redirect(`/checks?urls=${outcome.ok ? "pass" : "fail"}&detail=${encodeURIComponent(outcome.detail)}`);
}

export async function checkSenderAction() {
  const session = await requireAdmin();
  const outcome = await checkSender(actorFor(session));
  redirect(`/checks?domain=${outcome.ok ? "pass" : "fail"}&detail=${encodeURIComponent(outcome.detail)}`);
}

export async function providerCheckAction() {
  const session = await requireAdmin();
  const outcome = await providerCredentialCheck(actorFor(session));
  redirect(`/checks?provider=${outcome.ok ? "pass" : "fail"}&detail=${encodeURIComponent(outcome.detail)}`);
}

export async function testEmailAction(formData: FormData) {
  const session = await requireAdmin();
  const to = String(formData.get("to") ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) fail("/checks", "Enter an address for the test message");
  const outcome = await sendTestEmail(actorFor(session), to);
  redirect(`/checks?email=${outcome.ok ? "pass" : "fail"}&detail=${encodeURIComponent(outcome.detail)}`);
}

