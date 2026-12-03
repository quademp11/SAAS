import type { Metadata } from "next";
import { Suspense } from "react";
import { VerifyEmailPanel } from "@/components/auth/auth-forms";

export const metadata: Metadata = { title: "Confirm your email" };
export const dynamic = "force-dynamic";

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<p className="text-[13px] text-muted">Checking your link…</p>}>
      <VerifyEmailPanel />
    </Suspense>
  );
}
