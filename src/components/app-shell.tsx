"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeftRight,
  BarChart3,
  Bell,
  Building2,
  ChevronDown,
  Command,
  LayoutDashboard,
  Moon,
  Package,
  Plus,
  ReceiptText,
  Search,
  Settings,
  Sparkles,
  Sun,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { business } from "@/lib/data";
import { Avatar, Progress, Toaster } from "./ui";

/* ----------------------------------------------------------------- brand */

export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <span className="inline-flex shrink-0" style={{ width: size, height: size }} aria-hidden>
      <svg className="mark-a" width={size} height={size} viewBox="0 0 28 28">
        <rect width="28" height="28" rx="8" fill="var(--accent)" />
        <path d="M8.5 19.5v-6" stroke="white" strokeWidth="2.3" strokeLinecap="round" />
        <path d="M14 19.5v-10" stroke="white" strokeWidth="2.3" strokeLinecap="round" />
        <path d="M19.5 19.5v-3.5" stroke="white" strokeWidth="2.3" strokeLinecap="round" opacity="0.55" />
      </svg>
      <svg className="mark-b" width={size} height={size} viewBox="0 0 28 28">
        <rect width="28" height="28" rx="8" fill="var(--accent)" />
        <path
          d="M8.6 8.8h8.1a2.9 2.9 0 0 1 2.9 2.9v9.5h-8.1a2.9 2.9 0 0 1-2.9-2.9V8.8Z"
          fill="none"
          stroke="white"
          strokeWidth="1.9"
          strokeLinejoin="round"
        />
        <path d="M12 8.8v12.4" stroke="white" strokeWidth="1.4" opacity="0.7" />
        <path d="M15.4 13.2h2.4M15.4 16.4h2.4" stroke="white" strokeWidth="1.3" opacity="0.85" strokeLinecap="round" />
      </svg>
    </span>
  );
}

export function Wordmark() {
  return (
    <span className="text-[15px] font-semibold tracking-[-0.02em] text-ink">
      <span className="brand-word-a">Nizam</span>
      <span className="brand-word-b">Daftar</span>
    </span>
  );
}

/* ------------------------------------------------------------- preferences */

function useTheme() {
  const [dark, setDark] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  const toggle = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("theme", next ? "dark" : "light");
    } catch {
      /* private mode */
    }
  };

  return { dark, mounted, toggle };
}

function ThemeToggle() {
  const { dark, mounted, toggle } = useTheme();
  return (
    <button className="icon-btn" onClick={toggle} aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}>
      {mounted && dark ? <Sun /> : <Moon />}
    </button>
  );
}

function BrandToggle() {
  const [brand, setBrand] = useState<"a" | "b">("a");

  useEffect(() => {
    const current = document.documentElement.dataset.brand;
    if (current === "b") setBrand("b");
  }, []);

  const toggle = () => {
    const next = brand === "a" ? "b" : "a";
    setBrand(next);
    document.documentElement.dataset.brand = next;
    try {
      localStorage.setItem("brand", next);
    } catch {
      /* private mode */
    }
  };

  return (
    <button
      className="hidden h-[26px] items-center gap-1 rounded-full border border-line bg-[var(--surface-2)] px-2 text-[10.5px] font-semibold text-muted transition-colors hover:text-ink xl:inline-flex"
      onClick={toggle}
      aria-label={`${brand === "a" ? "Nizam" : "Daftar"} — switch brand direction`}
      title="Switch brand direction"
    >
      <Sparkles className="h-3 w-3" aria-hidden />
      {brand === "a" ? "Nizam" : "Daftar"}
    </button>
  );
}

/* ------------------------------------------------------------------ search */

const commands = [
  { label: "Dashboard", hint: "Overview", href: "/dashboard", icon: LayoutDashboard },
  { label: "New sale", hint: "Create an invoice", href: "/sales/new", icon: Plus },
  { label: "Customers", hint: "Ledger and udhaar", href: "/customers/c-1042", icon: Users },
  { label: "Inventory", hint: "Products and stock", href: "/inventory", icon: Package },
  { label: "Reports", hint: "Profit & loss", href: "/reports", icon: BarChart3 },
  { label: "Plans and pricing", hint: "Subscription", href: "/pricing", icon: ReceiptText },
  { label: "Admin · Plans", hint: "Vendor panel", href: "/admin/plans", icon: Settings },
  { label: "Design system", hint: "Tokens and components", href: "/design", icon: Sparkles },
];

function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return commands;
    return commands.filter(
      (item) => item.label.toLowerCase().includes(needle) || item.hint.toLowerCase().includes(needle),
    );
  }, [query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  if (!open) return null;

  const go = (href: string) => {
    onClose();
    router.push(href);
  };

  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Command palette" style={{ top: "12vh" }}>
        <div className="flex items-center gap-2.5 border-b border-line px-4">
          <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") onClose();
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActive((current) => Math.min(results.length - 1, current + 1));
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                setActive((current) => Math.max(0, current - 1));
              }
              if (event.key === "Enter" && results[active]) go(results[active].href);
            }}
            placeholder="Search or jump to…"
            className="h-12 w-full bg-transparent text-[14px] text-ink outline-none placeholder:text-muted"
            aria-label="Search commands"
          />
          <button className="icon-btn h-7 w-7" onClick={onClose} aria-label="Close">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="max-h-[52vh] overflow-y-auto p-2">
          <div className="px-2 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-muted">
            Jump to
          </div>
          {results.length === 0 ? (
            <div className="px-3 py-8 text-center text-[12.5px] text-muted">Nothing matches “{query}”.</div>
          ) : (
            results.map((item, index) => (
              <button
                key={item.href}
                onClick={() => go(item.href)}
                onMouseEnter={() => setActive(index)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-[9px] px-2.5 py-2 text-start transition-colors",
                  index === active ? "bg-[var(--surface-2)]" : "hover:bg-[var(--surface-2)]",
                )}
              >
                <span className="grid h-7 w-7 place-items-center rounded-[7px] border border-line bg-[var(--surface)] text-ink-2">
                  <item.icon className="h-3.5 w-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-ink">{item.label}</span>
                  <span className="block text-[11.5px] text-muted">{item.hint}</span>
                </span>
                <span className="kbd">↵</span>
              </button>
            ))
          )}
        </div>
        <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-[10.5px] text-muted">
          <span className="flex items-center gap-1">
            <span className="kbd">↑</span>
            <span className="kbd">↓</span> to navigate
          </span>
          <span className="flex items-center gap-1">
            <span className="kbd">esc</span> to close
          </span>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ nav */

const navGroups = [
  {
    label: "Overview",
    items: [{ href: "/dashboard", label: "Dashboard", icon: LayoutDashboard }],
  },
  {
    label: "Sales",
    items: [
      { href: "/sales/new", label: "New sale", icon: Plus },
      { href: "/customers/c-1042", label: "Customers", icon: Users },
      { href: "/inventory", label: "Products", icon: Package },
    ],
  },
  {
    label: "Money",
    items: [
      { href: "/reports", label: "Reports", icon: BarChart3 },
      { href: "/pricing", label: "Plan & billing", icon: Wallet },
    ],
  },
];

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 px-4 pb-5 pt-5">
        <BrandMark />
        <Wordmark />
        <span className="ms-auto rounded-[5px] border border-line px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.06em] text-muted">
          Beta
        </span>
      </div>

      <div className="px-3">
        <button className="flex w-full items-center gap-2.5 rounded-[11px] border border-line bg-[var(--surface-2)] px-2.5 py-2 text-start transition-colors hover:border-[var(--line-strong)]">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[7px] bg-[var(--accent-soft)] text-[var(--accent-soft-ink)]">
            <Building2 className="h-3.5 w-3.5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px] font-semibold text-ink">{business.name}</span>
            <span className="block truncate text-[10.5px] text-muted">
              {business.city} · {business.currency}
            </span>
          </span>
          <ArrowLeftRight className="h-3 w-3 shrink-0 text-muted" aria-hidden />
        </button>
      </div>

      <nav className="mt-1 flex-1 overflow-y-auto px-3 pb-4" aria-label="Main">
        {navGroups.map((group) => (
          <div key={group.label}>
            <div className="nav-group-label">{group.label}</div>
            {group.items.map((item) => {
              const isActive =
                item.href === "/customers/c-1042"
                  ? pathname.startsWith("/customers")
                  : pathname === item.href || (item.href === "/dashboard" && pathname === "/");
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  data-active={isActive}
                  className="nav-item"
                  onClick={onNavigate}
                >
                  <item.icon aria-hidden />
                  {item.label}
                  {item.href === "/sales/new" ? <span className="kbd ms-auto">N</span> : null}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="px-3 pb-3">
        <div className="rounded-[13px] border border-line bg-[linear-gradient(180deg,var(--accent-soft),transparent)] p-3">
          <div className="flex items-center justify-between">
            <span className="text-[11.5px] font-semibold text-[var(--accent-soft-ink)]">Free trial</span>
            <span className="text-[10.5px] font-medium text-muted">{business.trialDaysLeft} days left</span>
          </div>
          <Progress value={0.8} className="mt-2" />
          <Link
            href="/pricing"
            className="mt-2.5 inline-flex text-[11.5px] font-semibold text-[var(--accent-soft-ink)] hover:opacity-75"
          >
            Choose a plan →
          </Link>
        </div>
      </div>

      <div className="border-t border-line px-3 py-3">
        <div className="flex items-center gap-2.5">
          <Avatar initials={business.initials} accent size={30} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12px] font-semibold text-ink">{business.owner}</div>
            <div className="text-[10.5px] text-muted">Owner</div>
          </div>
          <Link href="/design" className="icon-btn h-7 w-7" aria-label="Settings">
            <Settings />
          </Link>
        </div>
        <div className="mt-2 px-0.5 text-[9.5px] uppercase tracking-[0.06em] text-muted">Prototype · Phase 0</div>
      </div>
    </div>
  );
}

function MobileTabs({ onMore }: { onMore: () => void }) {
  const pathname = usePathname();
  const tabs = [
    { href: "/dashboard", label: "Home", icon: LayoutDashboard },
    { href: "/sales/new", label: "Sell", icon: Plus },
    { href: "/inventory", label: "Stock", icon: Package },
    { href: "/reports", label: "Reports", icon: BarChart3 },
  ];

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-[color-mix(in_oklab,var(--bg)_86%,transparent)] pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden"
      aria-label="Primary"
    >
      <div className="mx-auto grid max-w-md grid-cols-5">
        {tabs.map((tab) => {
          const active =
            tab.href === "/sales/new"
              ? pathname === "/sales/new"
              : tab.href === "/inventory"
                ? pathname.startsWith("/inventory")
                : pathname.startsWith(tab.href);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={cn(
                "flex h-[60px] flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors",
                active ? "text-[var(--accent-soft-ink)]" : "text-muted",
              )}
            >
              <tab.icon className="h-[19px] w-[19px]" aria-hidden />
              {tab.label}
            </Link>
          );
        })}
        <button
          onClick={onMore}
          className="flex h-[60px] flex-col items-center justify-center gap-1 text-[10px] font-medium text-muted"
          aria-label="More navigation"
        >
          <Command className="h-[19px] w-[19px]" aria-hidden />
          More
        </button>
      </div>
    </nav>
  );
}

/* ------------------------------------------------------------------ shell */

export function AppShell({ children }: { children: ReactNode }) {
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
      const target = event.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable;
      if (!typing && event.key.toLowerCase() === "n" && !event.metaKey && !event.ctrlKey) {
        window.location.href = "/sales/new";
      }
    };
    const onOpen = () => setPaletteOpen(true);
    document.addEventListener("keydown", onKey);
    window.addEventListener("app:cmd", onOpen);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("app:cmd", onOpen);
    };
  }, []);

  return (
    <div className="min-h-dvh">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-[80] focus:rounded-lg focus:bg-[var(--surface)] focus:px-3 focus:py-2 focus:text-[13px] focus:shadow-lg"
      >
        Skip to content
      </a>

      <aside className="fixed inset-y-0 start-0 z-30 hidden w-[248px] border-e border-line bg-[var(--surface)] lg:block">
        <SidebarContent />
      </aside>

      <div className="lg:ps-[248px]">
        <header className="sticky top-0 z-30 flex h-[58px] items-center gap-3 border-b border-line bg-[color-mix(in_oklab,var(--bg)_82%,transparent)] px-4 backdrop-blur-xl lg:px-8">
          <div className="flex items-center gap-2.5 lg:hidden">
            <BrandMark size={26} />
            <Wordmark />
          </div>

          <button
            onClick={() => setPaletteOpen(true)}
            className="hidden h-[34px] w-[290px] items-center gap-2 rounded-[9px] border border-line bg-[var(--surface)] px-3 text-[12.5px] text-muted transition-colors hover:border-[var(--line-strong)] lg:flex"
          >
            <Search className="h-3.5 w-3.5" aria-hidden />
            <span>Search or jump to…</span>
            <span className="kbd ms-auto">⌘K</span>
          </button>

          <div className="ms-auto flex items-center gap-1">
            <button className="icon-btn lg:hidden" onClick={() => setPaletteOpen(true)} aria-label="Search">
              <Search />
            </button>
            <BrandToggle />
            <ThemeToggle />
            <button className="icon-btn relative" aria-label="Notifications">
              <Bell />
              <span className="absolute end-[8px] top-[8px] h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
            </button>
            <Link href="/design" className="ms-1 hidden items-center gap-2 rounded-full border border-line bg-[var(--surface)] py-1 pe-2.5 ps-1 lg:flex">
              <Avatar initials={business.initials} accent size={24} />
              <span className="text-[12px] font-medium text-ink">{business.owner}</span>
              <ChevronDown className="h-3 w-3 text-muted" aria-hidden />
            </Link>
            <Link href="/design" className="lg:hidden" aria-label={`${business.initials} account menu`}>
              <Avatar initials={business.initials} accent size={28} />
            </Link>
          </div>
        </header>

        <main id="content" className="mx-auto w-full max-w-[1280px] px-4 pb-28 pt-5 lg:px-8 lg:pb-14 lg:pt-8">
          {children}
        </main>
      </div>

      <MobileTabs onMore={() => setPaletteOpen(true)} />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <Toaster />
    </div>
  );
}
