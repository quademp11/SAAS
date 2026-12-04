import Link from "next/link";
import { logoutAction } from "@/app/actions";
import { requireAdmin } from "@/lib/session";

export const dynamic = "force-dynamic";

const NAV = [
  { href: "/settings", label: "Settings" },
  { href: "/checks", label: "Checks" },
  { href: "/go-live", label: "Go-live" },
];

export default async function AdminShell({ children }: { children: React.ReactNode }) {
  const session = await requireAdmin();
  return (
    <>
      <header className="border-b border-line bg-[var(--surface)]">
        <div className="mx-auto flex h-[56px] w-full max-w-[1120px] items-center gap-4 px-4">
          <span className="text-[13.5px] font-semibold tracking-[-0.02em]">Platform admin</span>
          <nav aria-label="Admin sections" className="flex items-center gap-1 text-[12.5px]">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="rounded-md px-2.5 py-1.5 text-ink-2 hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="ms-auto flex items-center gap-3 text-[11.5px] text-muted">
            <span>
              {session.email} · {session.role}
            </span>
            <form action={logoutAction}>
              <button type="submit" className="btn btn-ghost btn-sm">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1120px] px-4 py-6 lg:py-8">{children}</main>
    </>
  );
}
