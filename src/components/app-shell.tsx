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
  FileUp,
  LayoutDashboard,
  Moon,
  Package,
  Plus,
  ReceiptText,
  Search,
  Settings,
  Sun,
  UserRound,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { brand, t } from "@/lib/brand";
import { cn } from "@/lib/cn";
import { t as tText } from "@/lib/i18n";
import { useActiveBusiness } from "@/lib/live-business";
import { Avatar, Dialog, Field, Input, Progress, Select, Toaster, toast } from "./ui";

/* ----------------------------------------------------------------- brand */

export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <span className="inline-flex shrink-0" style={{ width: size, height: size }} aria-hidden>
      <svg width={size} height={size} viewBox="0 0 28 28">
        <rect width="28" height="28" rx="8" fill={brand.colors.accent} />
        <path d="M8.5 19.5v-6" stroke="white" strokeWidth="2.3" strokeLinecap="round" />
        <path d="M14 19.5v-10" stroke="white" strokeWidth="2.3" strokeLinecap="round" />
        <path d="M19.5 19.5v-3.5" stroke="white" strokeWidth="2.3" strokeLinecap="round" opacity="0.55" />
      </svg>
    </span>
  );
}

export function Wordmark() {
  return (
    <span className="text-[15px] font-semibold tracking-[-0.02em] text-ink">{t("brand.name")}</span>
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

/* ------------------------------------------------------------------ search */

type CommandItem = { label: string; hint: string; href: string; icon: typeof LayoutDashboard };

const commands: CommandItem[] = [
  { label: "Dashboard", hint: "Overview", href: "/dashboard", icon: LayoutDashboard },
  { label: "New sale", hint: "Create an invoice", href: "/sales/new", icon: Plus },
  { label: "Customers", hint: "People you invoice", href: "/customers", icon: Users },
  { label: "Products", hint: "What you sell", href: "/products", icon: Package },
  { label: "Suppliers", hint: "Who you buy from", href: "/suppliers", icon: Building2 },
  { label: "Expenses", hint: "Money that went out", href: "/expenses", icon: ReceiptText },
  { label: "Accounts", hint: "Cash, bank and wallet", href: "/accounts", icon: Wallet },
  { label: tText("reports.nav.sales_summary"), hint: "Sales report", href: "/reports/sales_summary", icon: BarChart3 },
  { label: tText("reports.nav.receivables_ageing"), hint: "What customers owe", href: "/reports/receivables_ageing", icon: BarChart3 },
  { label: tText("reports.nav.profit_loss"), hint: "Revenue, cost and expenses", href: "/reports/profit_loss", icon: BarChart3 },
  { label: tText("reports.nav.expense_summary"), hint: "Spending by category", href: "/reports/expense_summary", icon: BarChart3 },
  { label: tText("reports.nav.tax_summary"), hint: "Output and input tax", href: "/reports/tax_summary", icon: BarChart3 },
  { label: tText("reports.nav.account_balances"), hint: "Balances from the journal", href: "/reports/account_balances", icon: BarChart3 },
  { label: tText("reports.nav.overdue_invoices"), hint: "Invoices past their due date", href: "/reports/overdue_invoices", icon: BarChart3 },
  { label: "Import", hint: "CSV or Excel", href: "/import", icon: FileUp },
  { label: "Plans and pricing", hint: "Subscription", href: "/pricing", icon: ReceiptText },
];

function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const { business: liveBusiness } = useActiveBusiness();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [live, setLive] = useState<CommandItem[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  // Records come from the server, scoped to this business. Pages are local.
  useEffect(() => {
    const needle = query.trim();
    if (!open || !liveBusiness || needle.length < 2) {
      setLive([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(
          `/api/businesses/${liveBusiness.id}/search?q=${encodeURIComponent(needle)}`,
          { cache: "no-store" },
        );
        if (!response.ok) return;
        const body = (await response.json()) as {
          hits?: { kind: string; title: string; subtitle: string; href: string }[];
        };
        const icons: Record<string, typeof LayoutDashboard> = {
          customer: Users,
          product: Package,
          supplier: Building2,
          page: LayoutDashboard,
        };
        if (!cancelled) {
          setLive(
            (body.hits ?? []).map((hit) => ({
              label: hit.title,
              hint: hit.subtitle,
              href: hit.href,
              icon: icons[hit.kind] ?? LayoutDashboard,
            })),
          );
        }
      } catch {
        /* an offline palette still lists pages */
      }
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query, liveBusiness]);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return commands;
    if (needle.length >= 2) return live;
    return commands.filter(
      (item) => item.label.toLowerCase().includes(needle) || item.hint.toLowerCase().includes(needle),
    );
  }, [query, live]);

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
      { href: "/customers", label: tText("nav.customers"), icon: Users },
      { href: "/products", label: tText("nav.products"), icon: Package },
      { href: "/suppliers", label: tText("nav.suppliers"), icon: Building2 },
    ],
  },
  {
    label: "Money",
    items: [
      { href: "/expenses", label: tText("nav.expenses"), icon: ReceiptText },
      { href: "/accounts", label: tText("nav.accounts"), icon: Wallet },
      { href: "/import", label: tText("nav.import"), icon: FileUp },
      { href: "/pricing", label: "Plan & billing", icon: Wallet },
    ],
  },
  {
    label: tText("nav.reports"),
    items: [
      { href: "/reports/sales_summary", label: tText("reports.nav.sales_summary"), icon: BarChart3 },
      { href: "/reports/receivables_ageing", label: tText("reports.nav.receivables_ageing"), icon: BarChart3 },
      { href: "/reports/profit_loss", label: tText("reports.nav.profit_loss"), icon: BarChart3 },
      { href: "/reports/expense_summary", label: tText("reports.nav.expense_summary"), icon: BarChart3 },
      { href: "/reports/tax_summary", label: tText("reports.nav.tax_summary"), icon: BarChart3 },
      { href: "/reports/account_balances", label: tText("reports.nav.account_balances"), icon: BarChart3 },
      { href: "/reports/overdue_invoices", label: tText("reports.nav.overdue_invoices"), icon: BarChart3 },
    ],
  },
];

/** Days left in the trial, from the date the server recorded. Null when unknown. */
function trialDaysLeft(trialEndsAt: string | null): number | null {
  if (!trialEndsAt) return null;
  const ms = new Date(trialEndsAt).getTime() - Date.now();
  return Number.isFinite(ms) ? Math.max(0, Math.ceil(ms / 86_400_000)) : null;
}

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { business: activeBusiness } = useActiveBusiness();
  const displayName = activeBusiness?.name ?? "Your business";
  const daysLeft = trialDaysLeft(activeBusiness?.trialEndsAt ?? null);
  const roleLabel = activeBusiness?.role ? activeBusiness.role[0]!.toUpperCase() + activeBusiness.role.slice(1) : "Member";
  const initials = initialsOf(activeBusiness?.name ?? "");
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
            <span className="block truncate text-[12.5px] font-semibold text-ink">{displayName}</span>
            <span className="block truncate text-[10.5px] text-muted">
              {activeBusiness?.country || "—"} · {activeBusiness?.currency ?? "AED"}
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
                item.href === "/dashboard"
                  ? pathname === item.href || pathname === "/"
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);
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
            <span className="text-[10.5px] font-medium text-muted">
              {daysLeft === null ? "See plan" : `${daysLeft} days left`}
            </span>
          </div>
          <Progress value={daysLeft === null ? 0 : Math.max(0, Math.min(1, daysLeft / 10))} className="mt-2" />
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
          <Avatar initials={initials || "?"} accent size={30} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12px] font-semibold text-ink">{displayName}</div>
            <div className="text-[10.5px] text-muted">{roleLabel}</div>
          </div>
          <Link href="/settings" className="icon-btn h-7 w-7" aria-label="Settings">
            <Settings />
          </Link>
        </div>
      </div>
    </div>
  );
}

function MobileTabs({ onMore }: { onMore: () => void }) {
  const pathname = usePathname();
  const tabs = [
    { href: "/dashboard", label: "Home", icon: LayoutDashboard },
    { href: "/sales/new", label: "Sell", icon: Plus },
    { href: "/products", label: "Stock", icon: Package },
    { href: "/customers", label: "Customers", icon: Users },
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
              :             tab.href === "/products"
                ? pathname.startsWith("/products")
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

/* --------------------------------------------------------------- quick add */

function QuickAdd({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { business: liveBusiness } = useActiveBusiness();
  const [kind, setKind] = useState<"customers" | "products" | "suppliers">("customers");
  const [name, setName] = useState("");
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setName("");
      setDetail("");
      setError("");
    }
  }, [open]);

  const submit = async () => {
    if (!liveBusiness || name.trim() === "") return;
    setBusy(true);
    setError("");
    const payload: Record<string, unknown> = { name: name.trim() };
    if (kind === "products") payload.priceMinor = Math.round(Number(detail || 0) * 100);
    else payload.phone = detail.trim();
    try {
      const response = await fetch(`/api/businesses/${liveBusiness.id}/${kind}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = (body as { error?: { message?: string } }).error?.message;
        setError(message ?? tText("common.error"));
        return;
      }
      toast(tText("quickAdd.saved", { name: name.trim() }));
      window.dispatchEvent(new CustomEvent("app:record-added", { detail: kind }));
      onClose();
    } catch {
      setError(tText("common.error"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} label={tText("quickAdd.title")} width={420}>
      <div className="p-5">
        <h2 className="text-[15px] font-semibold text-ink">{tText("quickAdd.title")}</h2>
        <div className="mt-3 space-y-3">
          <Field label={tText("nav.quickAdd")} htmlFor="quick-kind">
            <Select
              id="quick-kind"
              value={kind}
              onChange={(event) => setKind(event.target.value as typeof kind)}
            >
              <option value="customers">{tText("nav.quickAddCustomer")}</option>
              <option value="products">{tText("nav.quickAddProduct")}</option>
              <option value="suppliers">{tText("nav.quickAddSupplier")}</option>
            </Select>
          </Field>
          <Field
            label={
              kind === "products"
                ? tText("quickAdd.productName")
                : kind === "suppliers"
                  ? tText("quickAdd.supplierName")
                  : tText("quickAdd.customerName")
            }
            htmlFor="quick-name"
          >
            <Input
              id="quick-name"
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void submit();
                }
              }}
            />
          </Field>
          <Field label={kind === "products" ? tText("quickAdd.price") : tText("quickAdd.phone")} htmlFor="quick-detail">
            <Input
              id="quick-detail"
              inputMode={kind === "products" ? "decimal" : "tel"}
              value={detail}
              onChange={(event) => setDetail(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void submit();
                }
              }}
            />
          </Field>
        </div>
        {error ? (
          <p className="mt-3 text-[12px] font-medium text-[var(--bad)]" role="alert">
            {error}
          </p>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={onClose}>
            {tText("common.cancel")}
          </button>
          <button className="btn btn-primary" onClick={() => void submit()} disabled={busy || name.trim() === ""}>
            {busy ? tText("common.saving") : tText("common.save")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ shell */

export function AppShell({ children }: { children: ReactNode }) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const { business: activeBusiness } = useActiveBusiness();
  const displayName = activeBusiness?.name ?? "Your business";
  const initials = initialsOf(activeBusiness?.name ?? "");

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
            <button
              className="icon-btn"
              onClick={() => setQuickOpen(true)}
              aria-label={tText("nav.quickAdd")}
              title={tText("nav.quickAdd")}
            >
              <Plus />
            </button>
            <button className="icon-btn lg:hidden" onClick={() => setPaletteOpen(true)} aria-label="Search">
              <Search />
            </button>
            <ThemeToggle />
            <button className="icon-btn relative" aria-label="Notifications">
              <Bell />
              <span className="absolute end-[8px] top-[8px] h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
            </button>
            <Link href="/settings" className="ms-1 hidden items-center gap-2 rounded-full border border-line bg-[var(--surface)] py-1 pe-2.5 ps-1 lg:flex">
              <Avatar initials={initials || "?"} accent size={24} />
              <span className="text-[12px] font-medium text-ink">{displayName}</span>
              <ChevronDown className="h-3 w-3 text-muted" aria-hidden />
            </Link>
            {/* The mobile link shows no text: the initials arrive after the
                business loads, and a name built from them would change from
                "?" to the real letters. A person icon and one fixed label keep
                the accessible name the same in both states. */}
            <Link href="/settings" className="lg:hidden" aria-label="Account menu">
              <span
                className="grid h-7 w-7 place-items-center rounded-full border border-line bg-[var(--surface-2)] text-ink-2"
                aria-hidden
              >
                <UserRound className="h-4 w-4" />
              </span>
            </Link>
          </div>
        </header>

        <main id="content" className="mx-auto w-full max-w-[1280px] px-4 pb-28 pt-5 lg:px-8 lg:pb-14 lg:pt-8">
          {children}
        </main>
      </div>

      <MobileTabs onMore={() => setPaletteOpen(true)} />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <QuickAdd open={quickOpen} onClose={() => setQuickOpen(false)} />
      <Toaster />
    </div>
  );
}
