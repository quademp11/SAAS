import Link from "next/link";
import { BrandMark, Wordmark } from "@/components/app-shell";
import { resolveBrand } from "@/server/settings/resolve";

/** ISR: the support address comes from the registry, refreshed every minute. */
export const revalidate = 60;

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const view = await resolveBrand();
  return (
    <main className="min-h-dvh bg-[var(--surface-1)] px-4 py-8 sm:px-6 sm:py-12">
      <div className="mx-auto w-full max-w-[420px]">
        <Link
          href="/"
          className="mb-6 inline-flex items-center gap-2.5 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--accent)] sm:mb-8"
        >
          <BrandMark size={28} />
          <Wordmark />
        </Link>
        <div className="card card-pad">{children}</div>
        <p className="mt-6 text-center text-[11.5px] text-muted">
          Need help? {view.supportEmail}
        </p>
      </div>
    </main>
  );
}
