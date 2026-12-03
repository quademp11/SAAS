import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { BusinessSwitcher, SessionsPanel, TwoFactorPanel } from "@/components/auth/account-panels";
import { sessionFromToken } from "@/server/auth/service";
import { database } from "@/server/database";

export const metadata: Metadata = { title: "Account" };
export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const store = await cookies();
  const token = store.get("session")?.value;
  if (!token) redirect("/login");

  const session = await sessionFromToken(database(), token);
  if (!session) redirect("/login");

  return (
    <main className="min-h-dvh bg-[var(--surface-1)] px-4 py-8 sm:px-6 sm:py-12">
      <div className="mx-auto grid w-full max-w-[720px] gap-4">
        <div>
          <Link
            href="/dashboard"
            className="text-[12.5px] font-medium text-[var(--accent-soft-ink)] underline"
          >
            Back to the app
          </Link>
          <h1 className="display mt-2 text-[26px] font-semibold tracking-[-0.028em] text-ink">Account</h1>
          <p className="mt-1 text-[13px] text-muted">
            {session.user.email}
            {session.user.emailVerified ? " · verified" : " · not verified"}
          </p>
        </div>

        <BusinessSwitcher />
        <TwoFactorPanel />
        <SessionsPanel />
      </div>
    </main>
  );
}
