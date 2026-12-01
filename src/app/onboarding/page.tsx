"use client";

import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Check,
  Pill,
  Scissors,
  ShieldCheck,
  Sparkles,
  Store,
  Truck,
  UtensilsCrossed,
  Wifi,
} from "lucide-react";
import { useState } from "react";
import { BrandMark, Wordmark } from "@/components/app-shell";
import { Button, Field, Input, Progress, Switch } from "@/components/ui";
import { cn } from "@/lib/cn";

const steps = [
  { title: "Your business", hint: "Name, country and money" },
  { title: "Your trade", hint: "We shape the app around it" },
  { title: "What you sell", hint: "One product to begin" },
  { title: "First customer", hint: "Optional, skip if you like" },
  { title: "Ready", hint: "Sample data and trial" },
];

const industries = [
  { id: "retail", label: "Retail shop", icon: Store, hint: "Groceries, general trade, electronics" },
  { id: "pharmacy", label: "Pharmacy", icon: Pill, hint: "Batches, expiry, prescriptions" },
  { id: "salon", label: "Salon & barber", icon: Scissors, hint: "Services, staff, appointments" },
  { id: "restaurant", label: "Restaurant / café", icon: UtensilsCrossed, hint: "Menu, tables, takeaway" },
  { id: "wholesale", label: "Wholesale", icon: Truck, hint: "Bulk orders, suppliers, credit" },
  { id: "services", label: "Professional services", icon: Briefcase, hint: "Consulting, agencies, studios" },
];

export default function OnboardingPage() {
  const [step, setStep] = useState(0);
  const [name, setName] = useState("Marwa Trading");
  const [industry, setIndustry] = useState("retail");
  const [sample, setSample] = useState(true);
  const [done, setDone] = useState(false);

  const next = () => {
    if (step === 4) {
      setDone(true);
      return;
    }
    setStep((current) => Math.min(4, current + 1));
  };

  if (done) {
    return (
      <div className="min-h-dvh bg-[var(--bg)]">
        <header className="flex h-[64px] items-center gap-2.5 border-b border-line bg-[var(--surface)] px-5">
          <BrandMark />
          <Wordmark />
        </header>
        <main className="mx-auto max-w-[560px] px-5 py-14 text-center">
          <div className="rise mx-auto grid h-16 w-16 place-items-center rounded-full bg-[var(--good-soft)] text-[var(--good)]">
            <Check className="h-7 w-7" aria-hidden />
          </div>
          <h1 className="display mt-5 text-[30px] font-semibold tracking-[-0.03em] text-ink">Your trial has started</h1>
          <p className="mx-auto mt-2 max-w-[42ch] text-[13px] leading-relaxed text-muted">
            {name} is ready with 10 days of every feature. No card, no commitment — and your data is yours to export
            at any time.
          </p>

          <div className="card mt-6 divide-y divide-[var(--line)] p-0 text-start">
            {[
              { title: "Add your products", hint: "Or import a spreadsheet" },
              { title: "Send your first invoice", hint: "Three steps, under a minute" },
              { title: "Invite your accountant", hint: "Read-only, free on Growth" },
            ].map((item) => (
              <div key={item.title} className="flex items-center gap-3 px-4 py-3.5">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-line text-muted">
                  <Check className="h-3 w-3" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] font-medium text-ink">{item.title}</div>
                  <div className="text-[11px] text-muted">{item.hint}</div>
                </div>
                <ArrowRight className="h-3.5 w-3.5 text-muted" aria-hidden />
              </div>
            ))}
          </div>

          <div className="mt-6 flex flex-col gap-2 sm:flex-row">
            <Link href="/dashboard" className="flex-1">
              <Button variant="primary" size="lg" block iconRight={ArrowRight}>
                Go to my dashboard
              </Button>
            </Link>
            <Link href="/pricing" className="flex-1">
              <Button size="lg" block>
                See plans
              </Button>
            </Link>
          </div>
          <p className="mt-5 text-[10.5px] text-muted">Trial ends 11 December 2026 · needs an internet connection</p>
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--bg)]">
      <header className="flex h-[60px] shrink-0 items-center gap-2.5 border-b border-line bg-[var(--surface)] px-4 lg:px-6">
        <BrandMark />
        <Wordmark />
        <span className="ms-2 hidden text-[11.5px] text-muted sm:inline">Set up your business</span>
        <Link href="/dashboard" className="ms-auto text-[12px] font-medium text-muted hover:text-ink">
          Save and exit
        </Link>
      </header>

      <div className="mx-auto flex w-full max-w-[980px] flex-1 flex-col gap-6 px-4 py-6 lg:flex-row lg:gap-10 lg:px-8 lg:py-10">
        <aside className="lg:w-[236px] lg:shrink-0">
          <div className="mb-2 flex items-center justify-between lg:hidden">
            <span className="text-[11.5px] font-medium text-ink-2">
              Step {step + 1} of {steps.length}
            </span>
            <span className="text-[11.5px] text-muted">{steps[step].title}</span>
          </div>
          <Progress value={(step + 1) / steps.length} className="lg:hidden" />

          <ol className="mt-5 hidden space-y-1 lg:block">
            {steps.map((entry, index) => {
              const complete = index < step;
              const current = index === step;
              return (
                <li key={entry.title}>
                  <div
                    className={cn(
                      "flex gap-3 rounded-[10px] px-2.5 py-2.5",
                      current && "bg-[var(--surface-2)]",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[10px] font-semibold",
                        complete && "border-transparent bg-[var(--accent)] text-[var(--accent-ink)]",
                        current && "border-[var(--accent)] text-[var(--accent-soft-ink)]",
                        !complete && !current && "border-[var(--line-strong)] text-muted",
                      )}
                    >
                      {complete ? <Check className="h-3 w-3" aria-hidden /> : index + 1}
                    </span>
                    <span>
                      <span className={cn("block text-[12.5px]", current ? "font-semibold text-ink" : "font-medium text-ink-2")}>
                        {entry.title}
                      </span>
                      <span className="block text-[10.5px] text-muted">{entry.hint}</span>
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>

          <div className="mt-6 hidden rounded-[12px] border border-line bg-[var(--surface)] p-3 lg:block">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink-2">
              <Wifi className="h-3.5 w-3.5 text-[var(--accent-soft-ink)]" aria-hidden /> Needs internet
            </div>
            <p className="mt-1.5 text-[10.5px] leading-relaxed text-muted">
              There is no offline mode. Your data lives on our servers so every device stays in sync.
            </p>
          </div>
        </aside>

        <main className="min-w-0 flex-1">
          <div className="card p-5 lg:p-7">
            {step === 0 ? (
              <div className="rise">
                <div className="eyebrow">Step 1</div>
                <h1 className="display mt-1.5 text-[24px] font-semibold tracking-[-0.028em] text-ink">
                  Let&apos;s set up your business
                </h1>
                <p className="mt-1 text-[12.5px] text-muted">You can change all of this later in Settings.</p>

                <div className="mt-6 grid gap-4">
                  <Field label="Business name" htmlFor="business-name">
                    <Input
                      id="business-name"
                      className="input-lg"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder="e.g. Marwa Trading"
                    />
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Country" htmlFor="country">
                      <select id="country" className="input input-lg select" defaultValue="AE">
                        <option value="AE">United Arab Emirates</option>
                        <option value="SA">Saudi Arabia</option>
                        <option value="PK">Pakistan</option>
                        <option value="GB">United Kingdom</option>
                        <option value="IN">India</option>
                      </select>
                    </Field>
                    <Field label="Currency" htmlFor="currency" hint="Locked once you post a transaction">
                      <select id="currency" className="input input-lg select" defaultValue="AED">
                        <option value="AED">AED — UAE dirham</option>
                        <option value="SAR">SAR — Saudi riyal</option>
                        <option value="PKR">PKR — Pakistani rupee</option>
                        <option value="USD">USD — US dollar</option>
                      </select>
                    </Field>
                  </div>
                  <Field label="Time zone" htmlFor="timezone" hint="Dates and reports follow this, not your device">
                    <select id="timezone" className="input input-lg select" defaultValue="Asia/Dubai">
                      <option value="Asia/Dubai">Asia/Dubai · GST (UTC+4)</option>
                      <option value="Asia/Karachi">Asia/Karachi · PKT (UTC+5)</option>
                      <option value="Asia/Riyadh">Asia/Riyadh · AST (UTC+3)</option>
                      <option value="Europe/London">Europe/London · GMT</option>
                    </select>
                  </Field>
                </div>

                <div className="mt-5 flex items-start gap-2 rounded-[10px] bg-[var(--surface-2)] p-3 text-[11px] leading-relaxed text-muted">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--good)]" aria-hidden />
                  <span>
                    Tax settings come next. We pre-fill UAE VAT at 5% and you can add any rate you need — nothing is
                    submitted to a tax authority.
                  </span>
                </div>
              </div>
            ) : null}

            {step === 1 ? (
              <div className="rise">
                <div className="eyebrow">Step 2</div>
                <h1 className="display mt-1.5 text-[24px] font-semibold tracking-[-0.028em] text-ink">
                  What kind of business is this?
                </h1>
                <p className="mt-1 text-[12.5px] text-muted">
                  We start you with the right modules, categories and vocabulary. You can change everything afterwards.
                </p>

                <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
                  {industries.map((item) => {
                    const active = industry === item.id;
                    return (
                      <button
                        key={item.id}
                        onClick={() => setIndustry(item.id)}
                        className={cn(
                          "flex items-start gap-3 rounded-[13px] border p-3.5 text-start transition-colors",
                          active
                            ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                            : "border-line bg-[var(--surface)] hover:border-[var(--line-strong)]",
                        )}
                        aria-pressed={active}
                      >
                        <span
                          className={cn(
                            "grid h-9 w-9 shrink-0 place-items-center rounded-[9px]",
                            active ? "bg-[var(--surface)] text-[var(--accent-soft-ink)]" : "bg-[var(--surface-2)] text-muted",
                          )}
                        >
                          <item.icon className="h-4 w-4" aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[12.5px] font-semibold text-ink">{item.label}</span>
                          <span className="block text-[10.5px] leading-relaxed text-muted">{item.hint}</span>
                        </span>
                        {active ? (
                          <span className="mt-0.5 grid h-4 w-4 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)]">
                            <Check className="h-2.5 w-2.5" aria-hidden />
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                <p className="mt-4 text-[11px] text-muted">
                  Templates are a starting point copied into your business — never a lock-in.
                </p>
              </div>
            ) : null}

            {step === 2 ? (
              <div className="rise">
                <div className="eyebrow">Step 3</div>
                <h1 className="display mt-1.5 text-[24px] font-semibold tracking-[-0.028em] text-ink">
                  What is one thing you sell?
                </h1>
                <p className="mt-1 text-[12.5px] text-muted">One product is enough to see how invoicing works.</p>

                <div className="mt-6 grid gap-4">
                  <Field label="Product or service name" htmlFor="product-name">
                    <Input id="product-name" className="input-lg" defaultValue="Basmati Rice 5 kg" />
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="Sell price" htmlFor="price">
                      <div className="relative">
                        <span className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-[12px] text-muted">
                          AED
                        </span>
                        <Input id="price" className="input-lg tnum ps-11" defaultValue="42.00" inputMode="decimal" />
                      </div>
                    </Field>
                    <Field label="Unit" htmlFor="unit">
                      <select id="unit" className="input input-lg select" defaultValue="bag">
                        <option value="bag">Bag</option>
                        <option value="piece">Piece</option>
                        <option value="kg">Kilogram</option>
                        <option value="hour">Hour</option>
                      </select>
                    </Field>
                    <Field label="Tax" htmlFor="tax">
                      <select id="tax" className="input input-lg select" defaultValue="vat5">
                        <option value="vat5">VAT 5%</option>
                        <option value="zero">Zero-rated</option>
                        <option value="none">No tax</option>
                      </select>
                    </Field>
                  </div>
                  <Field label="Opening stock" htmlFor="stock" hint="Optional — you can add stock later">
                    <Input id="stock" className="input-lg tnum" defaultValue="24" inputMode="numeric" />
                  </Field>
                </div>
              </div>
            ) : null}

            {step === 3 ? (
              <div className="rise">
                <div className="eyebrow">Step 4</div>
                <h1 className="display mt-1.5 text-[24px] font-semibold tracking-[-0.028em] text-ink">
                  Add your first customer
                </h1>
                <p className="mt-1 text-[12.5px] text-muted">
                  Optional. You can invoice walk-in customers without a record at all.
                </p>

                <div className="mt-6 grid gap-4">
                  <Field label="Customer name" htmlFor="customer-name">
                    <Input id="customer-name" className="input-lg" defaultValue="Ahmed Raza" />
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Phone" htmlFor="customer-phone" hint="Used for WhatsApp reminders">
                      <Input id="customer-phone" className="input-lg" defaultValue="+971 50 448 2210" inputMode="tel" />
                    </Field>
                    <Field label="Opening balance" htmlFor="opening" hint="What they already owe you, if anything">
                      <div className="relative">
                        <span className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-[12px] text-muted">
                          AED
                        </span>
                        <Input id="opening" className="input-lg tnum ps-11" defaultValue="0.00" inputMode="decimal" />
                      </div>
                    </Field>
                  </div>
                  <Field label="Credit limit" htmlFor="credit" hint="We warn you before they exceed it">
                    <div className="relative">
                      <span className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-[12px] text-muted">
                        AED
                      </span>
                      <Input id="credit" className="input-lg tnum ps-11" defaultValue="15,000.00" inputMode="decimal" />
                    </div>
                  </Field>
                </div>

                <button
                  onClick={next}
                  className="mt-5 text-[12px] font-medium text-muted underline decoration-[var(--line-strong)] underline-offset-4 hover:text-ink"
                >
                  Skip this for now
                </button>
              </div>
            ) : null}

            {step === 4 ? (
              <div className="rise">
                <div className="eyebrow">Step 5</div>
                <h1 className="display mt-1.5 text-[24px] font-semibold tracking-[-0.028em] text-ink">
                  One last choice
                </h1>
                <p className="mt-1 text-[12.5px] text-muted">Then your 10-day trial starts. No card required.</p>

                <div className="mt-6 flex items-start justify-between gap-4 rounded-[13px] border border-line p-4">
                  <div className="flex gap-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[9px] bg-[var(--accent-soft)] text-[var(--accent-soft-ink)]">
                      <Sparkles className="h-4 w-4" aria-hidden />
                    </span>
                    <div>
                      <div className="text-[12.5px] font-semibold text-ink">Start with sample data</div>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                        A small shop&apos;s customers, products and invoices so no screen is empty. Purged in one step
                        when you add your own records.
                      </p>
                    </div>
                  </div>
                  <Switch checked={sample} onChange={setSample} label="Start with sample data" />
                </div>

                <div className="mt-4 rounded-[13px] border border-line bg-[var(--surface-2)] p-4">
                  <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted">Your setup</div>
                  <dl className="mt-2.5 space-y-2 text-[12px]">
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">Business</dt>
                      <dd className="font-medium text-ink">{name || "Unnamed business"}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">Trade</dt>
                      <dd className="text-ink">{industries.find((entry) => entry.id === industry)?.label}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">Country and money</dt>
                      <dd className="text-ink">UAE · AED · VAT 5%</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">Trial</dt>
                      <dd className="text-ink">10 days, every feature</dd>
                    </div>
                  </dl>
                </div>

                <p className="mt-3 text-[10.5px] leading-relaxed text-muted">
                  By finishing you agree to the Terms and Privacy Policy. You can export or delete everything later.
                </p>
              </div>
            ) : null}

            <div className="mt-7 flex items-center justify-between gap-3 border-t border-line pt-4">
              <Button
                variant="ghost"
                icon={ArrowLeft}
                onClick={() => setStep((current) => Math.max(0, current - 1))}
                disabled={step === 0}
              >
                Back
              </Button>
              <div className="flex items-center gap-3">
                <span className="hidden text-[10.5px] text-muted sm:inline">
                  {step === 4 ? "No card required" : `${step + 1} of 5`}
                </span>
                <Button variant="primary" onClick={next} disabled={step === 0 && name.trim().length === 0}>
                  {step === 4 ? "Finish setup" : "Continue"}
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </Button>
              </div>
            </div>
          </div>

          <p className="mt-4 text-center text-[10.5px] text-muted lg:text-start">
            Prototype only — this writes nothing and creates no account.
          </p>
        </main>
      </div>
    </div>
  );
}
