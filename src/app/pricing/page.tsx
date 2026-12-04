"use client";

import Link from "next/link";
import { ArrowRight, Check, ChevronDown, CreditCard, Download, Plus, ShieldCheck, Wifi } from "lucide-react";
import { useState } from "react";
import { BrandMark, Wordmark } from "@/components/app-shell";
import { Badge, Button, Dialog, Field, Input, Segmented } from "@/components/ui";
import { t } from "@/lib/brand";
import { usePricingBrand } from "./brand-context";
import { plans } from "@/lib/data";
import { cn } from "@/lib/cn";

const faqs = [
  {
    q: "Does it work without internet?",
    a: "No. This is an online-only product and we say so before you pay. Your data lives on our servers, which is what keeps every device in sync and the ledger correct. If your connection drops, the app tells you and keeps the form you were filling in — it never pretends to save.",
  },
  {
    q: "What happens when the trial ends?",
    a: "Your business becomes read-only. You can still log in, search, view, print and export everything. Nothing is deleted, ever, and you can subscribe later to pick up exactly where you stopped.",
  },
  {
    q: "Can I export my data?",
    a: "Yes, at any time, from any plan including read-only. Every module exports to Excel or CSV, invoices download as PDF, and “Download all my data” gives you a ZIP with a README describing every column.",
  },
  {
    q: "Which countries and taxes are supported?",
    a: "Any country, because tax is configuration rather than code: any currency, any rate, inclusive or exclusive, compound taxes, and 0-, 2- or 3-decimal currencies. E-invoicing submissions (Saudi ZATCA, India IRN and similar) are not included at launch, and the app says so plainly.",
  },
  {
    q: "Can my accountant use it?",
    a: "Yes. Growth includes an accountant seat that is read-only and can be time-boxed to a filing period. Every login and export is visible to you, and you can revoke access at any moment.",
  },
  {
    q: "Who handles tax on the subscription?",
    a: "Paddle is the merchant of record. It calculates and remits sales tax or VAT in your jurisdiction, issues the receipt, and handles refunds and chargebacks. Prices are always in US dollars.",
  },
];

export default function PricingPage() {
  const { supportEmail } = usePricingBrand();
  const [billing, setBilling] = useState<"monthly" | "annual">("monthly");
  const [checkout, setCheckout] = useState<(typeof plans)[number] | null>(null);
  const [stage, setStage] = useState<"summary" | "paddle" | "done">("summary");

  const openCheckout = (plan: (typeof plans)[number]) => {
    setCheckout(plan);
    setStage("summary");
  };

  return (
    <div className="min-h-dvh bg-[var(--bg)]">
      <header className="sticky top-0 z-40 border-b border-line bg-[color-mix(in_oklab,var(--bg)_84%,transparent)] backdrop-blur-xl">
        <div className="mx-auto flex h-[60px] max-w-[1120px] items-center gap-3 px-4 lg:px-6">
          <Link href="/dashboard" className="flex items-center gap-2.5">
            <BrandMark />
            <Wordmark />
          </Link>
          <nav className="ms-6 hidden items-center gap-5 text-[12.5px] text-ink-2 md:flex">
            <a href="#plans" className="hover:text-ink">Pricing</a>
            <a href="#faq" className="hover:text-ink">Questions</a>
            <Link href="/design" className="hover:text-ink">Design system</Link>
          </nav>
          <div className="ms-auto flex items-center gap-2">
            <Link href="/dashboard" className="hidden text-[12.5px] font-medium text-ink-2 hover:text-ink sm:block">
              Sign in
            </Link>
            <Button variant="primary" size="sm" onClick={() => openCheckout(plans[1])}>
              Start free trial
            </Button>
          </div>
        </div>
      </header>

      <main>
        <section className="relative overflow-hidden px-4 pb-10 pt-14 text-center lg:pb-14 lg:pt-20">
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-[380px] opacity-[0.5]"
            style={{
              background:
                "radial-gradient(60% 70% at 50% 0%, var(--accent-soft) 0%, transparent 70%)",
            }}
          />
          <div className="relative mx-auto max-w-[720px]">
            <Badge tone="accent" className="mb-4">
              For owners, not accountants
            </Badge>
            <h1 className="display text-[36px] font-semibold leading-[1.06] tracking-[-0.035em] text-ink sm:text-[46px] lg:text-[54px]">
              Run your business.
              <br />
              Not a spreadsheet.
            </h1>
            <p className="mx-auto mt-4 max-w-[52ch] text-[14px] leading-relaxed text-ink-2 lg:text-[15px]">
              Sales, invoices, udhaar, stock, expenses and reports in one calm place — set up in five minutes and built
              for any country, currency or tax rate.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[11.5px] text-muted">
              <span className="flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5 text-[var(--good)]" aria-hidden /> 10-day trial
              </span>
              <span className="flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5 text-[var(--good)]" aria-hidden /> No card
              </span>
              <span className="flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5 text-[var(--good)]" aria-hidden /> Cancel anytime
              </span>
              <span className="flex items-center gap-1.5">
                <Wifi className="h-3.5 w-3.5" aria-hidden /> Internet required
              </span>
            </div>
          </div>
        </section>

        <section id="plans" className="px-4 pb-16">
          <div className="mx-auto max-w-[1120px]">
            <div className="mb-7 flex flex-col items-center gap-2">
              <Segmented
                options={[
                  { value: "monthly", label: "Monthly" },
                  { value: "annual", label: "Yearly" },
                ]}
                value={billing}
                onChange={setBilling}
              />
              <span className="text-[11px] text-muted">
                {billing === "annual" ? "Two months free, billed once a year" : "Switch to yearly and get two months free"}
              </span>
            </div>

            <div className="grid gap-4 lg:grid-cols-3">
              {plans.map((plan) => {
                const price = billing === "monthly" ? plan.monthly : plan.monthly * 10;
                const featured = plan.featured;
                return (
                  <div
                    key={plan.id}
                    className={cn(
                      "relative flex flex-col rounded-[18px] border bg-[var(--surface)] p-5 lg:p-6",
                      featured
                        ? "border-[var(--accent)] shadow-[var(--shadow-2)] lg:-mt-2 lg:mb-[-8px]"
                        : "border-line shadow-[var(--shadow-1)]",
                    )}
                  >
                    {featured ? (
                      <div className="absolute -top-3 start-5">
                        <Badge tone="accent" className="shadow-sm">Most popular</Badge>
                      </div>
                    ) : null}
                    <div className="flex items-baseline justify-between">
                      <h2 className="text-[15px] font-semibold text-ink">{plan.name}</h2>
                    </div>
                    <p className="mt-1 min-h-[36px] text-[12px] leading-relaxed text-muted">{plan.tagline}</p>

                    <div className="mt-4 flex items-baseline gap-1">
                      <span className="tnum text-[38px] font-semibold leading-none tracking-[-0.045em] text-ink">
                        ${price}
                      </span>
                      <span className="text-[12px] text-muted">/{billing === "monthly" ? "month" : "year"}</span>
                    </div>
                    <p className="mt-1 text-[10.5px] text-muted">
                      {billing === "annual" ? `≈ $${(price / 12).toFixed(2)} a month · 2 months free` : "Billed monthly in USD"}
                    </p>

                    <Button
                      className="mt-4"
                      variant={featured ? "primary" : "secondary"}
                      size="lg"
                      block
                      onClick={() => openCheckout(plan)}
                    >
                      Start 10-day trial
                    </Button>

                    <div className="mt-4 border-t border-line pt-3">
                      <ul className="space-y-1.5">
                        {plan.limits.map((limit) => (
                          <li key={limit} className="flex items-center gap-1.5 text-[11px] font-medium text-ink-2">
                            <span className="h-1 w-1 rounded-full bg-[var(--accent)]" />
                            {limit}
                          </li>
                        ))}
                      </ul>
                    </div>

                    <ul className="mt-3.5 space-y-2">
                      {plan.features.map((feature) => (
                        <li key={feature} className="flex items-start gap-2 text-[12px] text-ink-2">
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--good)]" aria-hidden />
                          {feature}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>

            <div className="mt-6 grid gap-3 rounded-[16px] border border-line bg-[var(--surface)] p-4 sm:grid-cols-3">
              {[
                { icon: Download, title: "Export anything, anytime", body: "Excel, CSV, PDF — even on a read-only account." },
                { icon: ShieldCheck, title: "Your data is never held hostage", body: "Expired means read-only, not locked out." },
                { icon: CreditCard, title: "Tax handled at checkout", body: "Paddle is the merchant of record, worldwide." },
              ].map((item) => (
                <div key={item.title} className="flex items-start gap-2.5">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[8px] bg-[var(--surface-2)] text-muted">
                    <item.icon className="h-3.5 w-3.5" aria-hidden />
                  </span>
                  <div>
                    <div className="text-[12px] font-semibold text-ink">{item.title}</div>
                    <div className="text-[10.5px] leading-relaxed text-muted">{item.body}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="faq" className="border-t border-line bg-[var(--surface)] px-4 py-14">
          <div className="mx-auto max-w-[760px]">
            <h2 className="display text-center text-[28px] font-semibold tracking-[-0.03em] text-ink">
              Questions owners actually ask
            </h2>
            <p className="mt-1.5 text-center text-[12.5px] text-muted">If something is not here, support answers in plain language.</p>
            <div className="mt-7 divide-y divide-[var(--line)] border-y border-line">
              {faqs.map((faq) => (
                <details key={faq.q} className="group py-3.5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[13px] font-medium text-ink [&::-webkit-details-marker]:hidden">
                    {faq.q}
                    <Plus className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-45" aria-hidden />
                  </summary>
                  <p className="mt-2 max-w-[68ch] pe-8 text-[12.5px] leading-relaxed text-muted">{faq.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="px-4 py-14">
          <div className="mx-auto flex max-w-[820px] flex-col items-center rounded-[20px] border border-line bg-[linear-gradient(140deg,var(--accent-soft),var(--surface)_60%)] px-6 py-10 text-center">
            <h2 className="display text-[26px] font-semibold tracking-[-0.03em] text-ink">Ten days. No card. Your own numbers.</h2>
            <p className="mt-2 max-w-[48ch] text-[12.5px] leading-relaxed text-ink-2">
              Set up in five minutes, send a real invoice tonight, and decide with your own data in front of you.
            </p>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row">
              <Link href="/onboarding">
                <Button variant="primary" size="lg" iconRight={ArrowRight}>
                  Start free trial
                </Button>
              </Link>
              <Link href="/dashboard">
                <Button size="lg">See the demo business</Button>
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line px-4 py-8">
        <div className="mx-auto flex max-w-[1120px] flex-col items-start justify-between gap-4 text-[11px] text-muted sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <BrandMark size={20} />
            <span>{t("footer.copyright")}</span>
          </div>
          <div className="flex flex-wrap gap-4">
            <Link href="/terms" className="hover:text-ink">
              Terms
            </Link>
            <Link href="/privacy" className="hover:text-ink">
              Privacy
            </Link>
            <span>Refund policy</span>
            <a href={`mailto:${supportEmail}`} className="hover:text-ink">
              {t("footer.support")}
            </a>
          </div>
        </div>
      </footer>

      <Dialog open={checkout !== null} onClose={() => setCheckout(null)} label="Checkout" width={440}>
        {checkout ? (
          <div>
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div>
                <h2 className="text-[14px] font-semibold text-ink">
                  {stage === "done" ? "You are all set" : "Start your trial"}
                </h2>
                <p className="mt-0.5 text-[11.5px] text-muted">
                  {stage === "done" ? "Prototype only — nothing was charged." : "10 days free, then subscribe if it fits."}
                </p>
              </div>
              <button className="icon-btn h-8 w-8" onClick={() => setCheckout(null)} aria-label="Close">
                <ChevronDown className="h-4 w-4 rotate-180" />
              </button>
            </div>

            {stage === "done" ? (
              <div className="px-5 py-8 text-center">
                <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[var(--good-soft)] text-[var(--good)]">
                  <Check className="h-5 w-5" aria-hidden />
                </div>
                <h3 className="mt-3 text-[15px] font-semibold text-ink">Trial started on {checkout.name}</h3>
                <p className="mx-auto mt-1 max-w-[32ch] text-[12px] leading-relaxed text-muted">
                  In the real product you would land in onboarding here, with the trial date already recorded.
                </p>
                <Link href="/onboarding">
                  <Button variant="primary" className="mt-4" block>
                    Continue to onboarding
                  </Button>
                </Link>
              </div>
            ) : stage === "paddle" ? (
              <div className="px-5 py-5">
                <div className="flex items-center gap-2 rounded-[10px] bg-[var(--surface-2)] px-3 py-2 text-[11px] text-ink-2">
                  <ShieldCheck className="h-4 w-4 text-[var(--good)]" aria-hidden />
                  Hosted by Paddle · card details never touch this app
                </div>
                <div className="mt-4 space-y-3">
                  <Field label="Card number" htmlFor="card">
                    <Input id="card" className="input-lg tnum" placeholder="4242 4242 4242 4242" disabled />
                  </Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Expiry" htmlFor="expiry">
                      <Input id="expiry" placeholder="12 / 28" disabled />
                    </Field>
                    <Field label="CVC" htmlFor="cvc">
                      <Input id="cvc" placeholder="123" disabled />
                    </Field>
                  </div>
                </div>
                <p className="mt-3 text-[10.5px] leading-relaxed text-muted">
                  Disabled on purpose: this prototype takes no payment. In production this entire panel is Paddle&apos;s
                  hosted checkout on their domain.
                </p>
                <Button variant="primary" size="lg" block className="mt-4" onClick={() => setStage("done")}>
                  Simulate successful payment
                </Button>
                <button
                  className="mt-2 w-full py-1 text-[11.5px] text-muted hover:text-ink"
                  onClick={() => setStage("summary")}
                >
                  Back to summary
                </button>
              </div>
            ) : (
              <div className="px-5 py-5">
                <div className="flex items-baseline justify-between">
                  <div>
                    <div className="text-[13px] font-semibold text-ink">{checkout.name} plan</div>
                    <div className="text-[11px] text-muted">
                      {billing === "monthly" ? "Billed monthly" : "Billed yearly · 2 months free"}
                    </div>
                  </div>
                  <div className="tnum text-[20px] font-semibold tracking-[-0.03em] text-ink">
                    ${billing === "monthly" ? checkout.monthly : checkout.monthly * 10}
                    <span className="text-[11px] font-normal text-muted">
                      /{billing === "monthly" ? "mo" : "yr"}
                    </span>
                  </div>
                </div>

                <div className="mt-4 space-y-2 rounded-[11px] bg-[var(--surface-2)] p-3 text-[12px]">
                  <div className="flex justify-between">
                    <span className="text-muted">Due today</span>
                    <span className="font-medium text-ink">$0.00</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">After the trial</span>
                    <span className="text-ink">${billing === "monthly" ? checkout.monthly : checkout.monthly * 10}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">Tax</span>
                    <span className="text-ink">Calculated by Paddle</span>
                  </div>
                </div>

                <div className="mt-4">
                  <Field label="Work email" htmlFor="checkout-email" hint="Your receipt and trial reminders go here">
                    <Input id="checkout-email" className="input-lg" type="email" placeholder="you@business.com" />
                  </Field>
                </div>

                <Button variant="primary" size="lg" block className="mt-4" onClick={() => setStage("paddle")}>
                  Continue to secure checkout
                </Button>
                <p className="mt-2 text-center text-[10px] leading-relaxed text-muted">
                  No card now. We ask for one only when you choose to subscribe.
                </p>
              </div>
            )}
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
