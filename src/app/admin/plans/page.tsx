"use client";

import Link from "next/link";
import {
  Activity,
  ArrowLeft,
  Building2,
  Check,
  ChevronRight,
  Flag,
  History,
  KeyRound,
  Layers,
  Moon,
  RefreshCw,
  Search,
  ShieldCheck,
  Sun,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, Card, Field, Input, Switch, Toaster, toast } from "@/components/ui";
import { BrandMark } from "@/components/app-shell";
import { adminBusinesses, adminPlans } from "@/lib/data";
import { cn } from "@/lib/cn";

const nav = [
  { label: "Plans & pricing", icon: Layers, active: true },
  { label: "Businesses", icon: Building2 },
  { label: "Feature flags", icon: Flag },
  { label: "Metrics", icon: Activity },
  { label: "Audit log", icon: History },
  { label: "Admin users", icon: Users },
];

const entitlements = [
  { label: "Inventory & purchasing", on: true },
  { label: "Custom fields", on: true },
  { label: "Report builder", on: true },
  { label: "Multi-location", on: false },
  { label: "API access", on: false },
];

function AdminThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  return (
    <button
      className="icon-btn"
      aria-label="Toggle theme"
      onClick={() => {
        const next = !dark;
        setDark(next);
        document.documentElement.classList.toggle("dark", next);
        try {
          localStorage.setItem("theme", next ? "dark" : "light");
        } catch {
          /* ignore */
        }
      }}
    >
      {dark ? <Sun /> : <Moon />}
    </button>
  );
}

export default function AdminPlansPage() {
  const [selected, setSelected] = useState("growth");
  const [published, setPublished] = useState(false);
  const plan = adminPlans.find((entry) => entry.id === selected) ?? adminPlans[1];

  return (
    <div className="min-h-dvh bg-[var(--bg)]">
      <header className="sticky top-0 z-30 flex h-[56px] items-center gap-3 border-b border-line bg-[var(--surface)] px-4 lg:px-6">
        <div className="flex items-center gap-2.5">
          <BrandMark size={24} />
          <span className="text-[13.5px] font-semibold tracking-[-0.02em] text-ink">Vendor admin</span>
        </div>
        <Badge tone="warn" className="hidden sm:inline-flex">
          Production
        </Badge>
        <div className="ms-auto flex items-center gap-2">
          <span className="hidden items-center gap-1.5 rounded-full border border-line px-2 py-1 text-[10.5px] font-medium text-ink-2 sm:flex">
            <ShieldCheck className="h-3 w-3 text-[var(--good)]" aria-hidden /> 2FA active
          </span>
          <AdminThemeToggle />
          <span className="avatar avatar-accent h-7 w-7 text-[10px]">MA</span>
          <span className="hidden text-[11.5px] font-medium text-ink sm:block">M. Abubakar</span>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-[1400px]">
        <aside className="hidden w-[212px] shrink-0 border-e border-line px-3 py-4 lg:block">
          <div className="px-2 pb-2 text-[10px] font-semibold uppercase tracking-[0.07em] text-muted">Vendor</div>
          <nav className="space-y-0.5">
            {nav.map((item) => (
              <button
                key={item.label}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-start text-[12px] transition-colors",
                  item.active ? "bg-[var(--surface-2)] font-semibold text-ink" : "text-ink-2 hover:bg-[var(--surface-2)]",
                )}
              >
                <item.icon className={cn("h-3.5 w-3.5", item.active ? "text-[var(--accent)]" : "text-muted")} aria-hidden />
                {item.label}
              </button>
            ))}
          </nav>
          <div className="mt-6 rounded-[10px] border border-line bg-[var(--surface)] p-3">
            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-ink">
              <KeyRound className="h-3 w-3 text-[var(--warn)]" aria-hidden /> Every read is logged
            </div>
            <p className="mt-1 text-[10px] leading-relaxed text-muted">
              Tenant data is reached only through audited functions. There is no bypass switch.
            </p>
          </div>
          <Link href="/dashboard" className="mt-4 flex items-center gap-1.5 px-2 text-[11px] text-muted hover:text-ink">
            <ArrowLeft className="h-3 w-3" aria-hidden /> Back to product
          </Link>
        </aside>

        <main className="min-w-0 flex-1 px-4 py-5 lg:px-7 lg:py-7">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="eyebrow">Vendor admin</div>
              <h1 className="display mt-1 text-[26px] font-semibold tracking-[-0.03em] text-ink">Plans &amp; pricing</h1>
              <p className="mt-1 text-[12px] text-muted">
                Version 4 is live · published 12 Nov 2026 by M. Abubakar · prices in USD
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button icon={History} onClick={() => toast("Version history opens")}>
                Version history
              </Button>
              <Button variant="primary" onClick={() => toast("New plan draft created")}>
                New plan
              </Button>
            </div>
          </div>

          <Card className="mb-4 flex flex-wrap items-center gap-3 border-[color-mix(in_oklab,var(--accent)_25%,var(--line))] bg-[linear-gradient(100deg,var(--accent-soft),transparent_70%)] py-3">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-[var(--surface)] text-[var(--accent-soft-ink)]">
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-semibold text-ink">
                Draft v5 is ready · 2 changes on Growth
              </div>
              <div className="text-[11px] text-ink-2">
                Paddle catalog synced · affects 412 businesses, 37 on grandfathered prices
              </div>
            </div>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                setPublished(true);
                toast("Published v5 · new subscribers see it now");
              }}
            >
              Publish v5
            </Button>
          </Card>

          {published ? (
            <div className="rise mb-4 flex items-center gap-2.5 rounded-[12px] border border-[color-mix(in_oklab,var(--good)_28%,var(--line))] bg-[var(--good-soft)] px-3.5 py-2.5">
              <Check className="h-4 w-4 text-[var(--good)]" aria-hidden />
              <p className="text-[11.5px] text-ink">
                <span className="font-semibold">v5 published.</span> Existing subscriptions keep their current prices;
                rollback is one click and creates v6.
              </p>
            </div>
          ) : null}

          <div className="grid gap-4 xl:grid-cols-[1.35fr_1fr]">
            <div className="space-y-4">
              <Card pad={false} className="overflow-hidden">
                <div className="flex items-center justify-between px-4 pb-3 pt-4">
                  <div>
                    <h2 className="text-[13px] font-semibold text-ink">Plan catalog</h2>
                    <p className="text-[10.5px] text-muted">Monthly and yearly prices are separate Paddle price objects</p>
                  </div>
                  <div className="relative hidden sm:block">
                    <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-muted" aria-hidden />
                    <input className="input h-8 w-[150px] ps-8 text-[11.5px]" placeholder="Find a plan" aria-label="Find a plan" />
                  </div>
                </div>
                <div className="table-wrap" tabIndex={0} role="region" aria-label="Plan catalog">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Plan</th>
                        <th className="num">Monthly</th>
                        <th className="num hidden sm:table-cell">Yearly</th>
                        <th className="num">Subscribers</th>
                        <th className="num hidden md:table-cell">MRR</th>
                        <th>Status</th>
                        <th className="w-6" />
                      </tr>
                    </thead>
                    <tbody>
                      {adminPlans.map((entry) => (
                        <tr
                          key={entry.id}
                          onClick={() => setSelected(entry.id)}
                          className={cn("cursor-pointer", entry.id === selected && "bg-[var(--accent-soft)]")}
                        >
                          <td>
                            <div className="strong text-[12px]">{entry.name}</div>
                            <div className="text-[10px] text-muted">{entry.paddle}</div>
                          </td>
                          <td className="num tnum">${entry.monthly}</td>
                          <td className="num tnum hidden sm:table-cell">${entry.annual}</td>
                          <td className="num tnum">{entry.subscribers}</td>
                          <td className="num tnum hidden md:table-cell">${entry.mrr.toLocaleString()}</td>
                          <td>
                            <Badge tone="good" dot>
                              {entry.status}
                            </Badge>
                          </td>
                          <td>
                            <ChevronRight className="h-3 w-3 text-muted" aria-hidden />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-[10.5px] text-muted">
                  <span>3 active plans · 692 subscriptions</span>
                  <span className="tnum">MRR $20,098</span>
                </div>
              </Card>

              <Card>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-[13px] font-semibold text-ink">Businesses</h2>
                    <p className="text-[10.5px] text-muted">Search, trial state and support actions — all audited</p>
                  </div>
                  <Button size="sm" onClick={() => toast("Business search and filters open")}>
                    Search businesses
                  </Button>
                </div>
                <div className="mt-3 divide-y divide-[var(--line)]">
                  {adminBusinesses.map((entry) => (
                    <div key={entry.name} className="flex flex-wrap items-center gap-2 py-2.5">
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[7px] bg-[var(--surface-2)] text-[10px] font-semibold text-ink-2">
                        {entry.country}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12px] font-medium text-ink">{entry.name}</div>
                        <div className="text-[10px] text-muted">{entry.plan} · {entry.country}</div>
                      </div>
                      <Badge
                        tone={entry.status === "Active" ? "good" : entry.status === "Trialing" ? "info" : "bad"}
                        dot
                      >
                        {entry.status === "Trialing" ? `${entry.days} days left` : entry.status}
                      </Badge>
                      {entry.status === "Trialing" ? (
                        <button
                          className="text-[10.5px] font-semibold text-[var(--accent-soft-ink)] hover:opacity-75"
                          onClick={() => toast(`Trial extended by 7 days for ${entry.name} · logged`)}
                        >
                          +7 days
                        </button>
                      ) : (
                        <button className="text-[10.5px] font-medium text-muted hover:text-ink" onClick={() => toast("Business detail opens (audited)")}>
                          Open
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </Card>
            </div>

            <div className="space-y-4">
              <Card>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[13px] font-semibold text-ink">{plan.name} · draft v5</h2>
                    <p className="text-[10.5px] text-muted">Immutable versions · publish to activate</p>
                  </div>
                  <Badge tone="accent">Draft</Badge>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3">
                  <Field label="Monthly (USD)" htmlFor="plan-monthly">
                    <Input id="plan-monthly" className="tnum" defaultValue={plan.monthly} />
                  </Field>
                  <Field label="Yearly (USD)" htmlFor="plan-yearly">
                    <Input id="plan-yearly" className="tnum" defaultValue={plan.annual} />
                  </Field>
                  <Field label="Trial days" htmlFor="plan-trial">
                    <Input id="plan-trial" className="tnum" defaultValue={plan.trial} />
                  </Field>
                  <Field label="Paddle price id" htmlFor="plan-paddle" hint="Synced">
                    <Input id="plan-paddle" defaultValue={plan.paddle} className="text-[11.5px]" />
                  </Field>
                </div>

                <div className="mt-4">
                  <div className="label">Limits</div>
                  <div className="space-y-2">
                    {[
                      ["Businesses", "1"],
                      ["Users", "8"],
                      ["Invoices / month", "5,000"],
                      ["Storage", "5 GB"],
                    ].map(([label, value]) => (
                      <div key={label} className="flex items-center justify-between gap-3 text-[11.5px]">
                        <span className="text-muted">{label}</span>
                        <span className="tnum rounded-[6px] border border-line px-2 py-0.5 font-medium text-ink">
                          {value}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="mt-4">
                  <div className="label">Entitlements</div>
                  <div className="space-y-1">
                    {entitlements.map((entry) => (
                      <div key={entry.label} className="flex items-center justify-between gap-3 rounded-[7px] py-1.5">
                        <span className={cn("text-[11.5px]", entry.on ? "text-ink" : "text-muted")}>{entry.label}</span>
                        <Switch checked={entry.on} onChange={() => toast("Draft updated — publish to apply")} label={entry.label} />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="mt-4 rounded-[10px] border border-line bg-[var(--surface-2)] p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-muted">Changes in v5</div>
                  <ul className="mt-2 space-y-1.5 text-[11px]">
                    <li className="flex items-start gap-1.5 text-ink-2">
                      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[var(--accent)]" />
                      User limit: 5 → 8
                    </li>
                    <li className="flex items-start gap-1.5 text-ink-2">
                      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[var(--accent)]" />
                      Custom fields entitlement added
                    </li>
                    <li className="flex items-start gap-1.5 text-muted">
                      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[var(--muted)]" />
                      Existing subscribers keep v4 until renewal
                    </li>
                  </ul>
                </div>

                <div className="mt-4 flex gap-2">
                  <Button block onClick={() => toast("Draft discarded")}>
                    Discard
                  </Button>
                  <Button
                    block
                    variant="primary"
                    onClick={() => {
                      setPublished(true);
                      toast("Published v5 · Paddle prices archived for v4");
                    }}
                  >
                    Publish
                  </Button>
                </div>
                <p className="mt-2 text-center text-[10px] text-muted">
                  Requires a reason (recorded) and 2FA re-authentication.
                </p>
              </Card>

              <Card>
                <div className="flex items-center gap-2">
                  <History className="h-3.5 w-3.5 text-muted" aria-hidden />
                  <h2 className="text-[12.5px] font-semibold text-ink">Recent versions</h2>
                </div>
                <ul className="mt-2.5 space-y-2">
                  {[
                    { v: "v4", note: "Custom fields on Growth", date: "12 Nov", live: true },
                    { v: "v3", note: "Yearly prices added", date: "04 Oct" },
                    { v: "v2", note: "Trial 7 → 10 days", date: "21 Sep" },
                  ].map((entry) => (
                    <li key={entry.v} className="flex items-center gap-2 text-[11px]">
                      <span className="tnum w-6 font-semibold text-ink">{entry.v}</span>
                      <span className="min-w-0 flex-1 truncate text-ink-2">{entry.note}</span>
                      <span className="text-muted">{entry.date}</span>
                      {entry.live ? <Badge tone="good">live</Badge> : (
                        <button className="text-[10.5px] font-medium text-[var(--accent-soft-ink)]" onClick={() => toast(`Rolled back to ${entry.v} as a new version`)}>
                          Restore
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          </div>
        </main>
      </div>
      <Toaster />
    </div>
  );
}
