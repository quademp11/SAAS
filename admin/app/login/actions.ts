"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { AdminAuthError, login } from "@/lib/auth";
import { adminDb } from "@/lib/db";
import { sessionCookieOptions } from "@/lib/session";

/**
 * Forwarded headers are trusted only behind the staging proxy; everywhere else
 * the address is unknown, and the account-keyed lockout still applies.
 */
async function callerIp(): Promise<string | null> {
  if (process.env.TRUSTED_PROXY !== "1") return null;
  const store = await headers();
  return store.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
}

export async function loginAction(formData: FormData) {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const totp = String(formData.get("totp") ?? "");

  try {
    const result = await login(adminDb, {
      email,
      password,
      totp,
      ip: await callerIp(),
      userAgent: (await headers()).get("user-agent"),
    });
    const store = await cookies();
    store.set({ ...sessionCookieOptions(result.expiresAt), value: result.token });
  } catch (error) {
    const message = error instanceof AdminAuthError ? error.message : "Sign-in is unavailable right now";
    redirect(`/login?error=${encodeURIComponent(message)}`);
  }
  redirect("/settings");
}
