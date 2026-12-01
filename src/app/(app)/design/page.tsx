"use client";

import {
  Check,
  ChevronRight,
  Download,
  Inbox,
  Info,
  Package,
  Plus,
  Sparkles,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useState } from "react";
import { BrandMark } from "@/components/app-shell";
import { AreaChart, Donut, Sparkline } from "@/components/charts";
import {
  Avatar,
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Progress,
  SectionTitle,
  Segmented,
  Sheet,
  Switch,
  toast,
} from "@/components/ui";
import { monthLabels, paymentMix, revenueByMonth, expenseByMonth, salesSpark } from "@/lib/data";
import { money } from "@/lib/money";

const swatches = [
  { name: "--bg", label: "Background" },
  { name: "--surface", label: "Surface" },
  { name: "--surface-2", label: "Surface 2" },
  { name: "--surface-3", label: "Surface 3" },
  { name: "--line", label: "Line" },
  { name: "--line-strong", label: "Line strong" },
  { name: "--ink", label: "Ink" },
  { name: "--ink-2", label: "Ink 2" },
  { name: "--muted", label: "Muted" },
  { name: "--accent", label: "Accent" },
  { name: "--accent-soft", label: "Accent soft" },
  { name: "--good", label: "Good" },
  { name: "--warn", label: "Warn" },
  { name: "--bad", label: "Bad" },
  { name: "--info", label: "Info" },
  { name: "--teal", label: "Teal" },
];

const references = [
  {
    site: "Stripe",
    took: "Type-led hero with one idea per section, gradient used only as atmosphere, generous vertical rhythm, and a pricing page that states the price plainly.",
    not: "No gradients inside the product UI, no brand blue, no copied copy.",
  },
  {
    site: "Linear",
    took: "Dense app chrome with a quiet sidebar, keyboard-first interactions (⌘K, N, Enter), low-contrast borders in dark mode, and product screenshots as the hero rather than abstract art.",
    not: "No dark-only identity, no mono type, no purple-black palette.",
  },
  {
    site: "Notion",
    took: "Neutral surfaces that let content lead, forgiving structure, and empty states that explain the next action in one sentence.",
    not: "No emoji-led navigation or hand-drawn illustration style.",
  },
  {
    site: "Vercel",
    took: "Monochrome restraint, precise small type, hairline borders instead of heavy shadows, and compact status chips.",
    not: "No pure-black marketing page, no geometric display face.",
  },
  {
    site: "shadcn dashboard",
    took: "The familiar KPI-card and data-table anatomy, sticky headers, and a neutral palette as the baseline for a tool people use daily.",
    not: "No copied layout or default component styling — the tokens and density are ours.",
  },
  {
    site: "Zoho Books",
    took: "A reminder of how much accounting vocabulary is assumed. Every label here is plain language, with jargon only where an accountant needs it.",
    not: "No dense form grids, no feature-first navigation, no saturated blue.",
  },
  {
    site: "QuickBooks",
    took: "Confirmation that trust comes from visible numbers and exports. We surface total, paid and balance on every money screen.",
    not: "No upsell banners inside the product, no mega-menu.",
  },
  {
    site: "Vyapar",
    took: "The category's real strength: invoice entry speed and very large totals. The composer keeps totals prominent and one primary action.",
    not: "No dated gradients, no cluttered toolbar.",
  },
  {
    site: "Khatabook",
    took: "Udhaar is a balance conversation, not an accounting one. The customer ledger leads with one number and a plain-language reminder.",
    not: "No consumer-app illustration style or red brand colour.",
  },
];

export default function DesignPage() {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [segment, setSegment] = useState("month");
  const [switchOn, setSwitchOn] = useState(true);

  return (
    <>
      <PageHeader
        eyebrow="Phase 0 · design foundation"
        title="Design system"
        subtitle="One token layer, two brand directions, and every primitive the eight prototype screens use. Switch theme and brand from the top bar — both are first-class."
        actions={
          <>
            <Button icon={Download} onClick={() => toast("Token sheet exports as JSON")}>
              Export tokens
            </Button>
            <Button variant="primary" icon={Sparkles} onClick={() => toast("Brand A is a placeholder — pick one after review")}>
              Brand directions
            </Button>
          </>
        }
      />

      <section className="mb-6">
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="relative overflow-hidden">
            <div className="absolute inset-x-0 top-0 h-24 bg-[linear-gradient(120deg,oklch(0.52_0.165_273),oklch(0.62_0.1_195))] opacity-90" />
            <div className="relative mt-10">
              <div className="flex items-center gap-3">
                <span className="inline-flex rounded-[10px] bg-[var(--surface)] p-2 shadow-[var(--shadow-2)]">
                  <BrandMark size={34} />
                </span>
                <div>
                  <h2 className="display text-[22px] font-semibold tracking-[-0.03em] text-ink">Nizam</h2>
                  <p className="text-[11.5px] text-muted">Direction A · order, system · indigo + teal</p>
                </div>
              </div>
              <p className="mt-3 text-[12.5px] leading-relaxed text-ink-2">
                Precise and modern. Inter everywhere, tabular money, cool greys, a single deep indigo accent with teal
                for secondary series. The logo is two ledger rules that read as a rising bar pair.
              </p>
              <div className="mt-3 flex items-center gap-2">
                {["oklch(0.515 0.165 273)", "oklch(0.575 0.095 195)", "oklch(0.235 0.014 265)", "oklch(0.981 0.003 255)"].map(
                  (color) => (
                    <span key={color} className="h-7 w-7 rounded-full border border-line" style={{ background: color }} />
                  ),
                )}
                <span className="ms-auto text-[10.5px] text-muted">Stripe · Linear · Vercel influence</span>
              </div>
              <div className="mt-4 rounded-[10px] border border-line bg-[var(--surface-2)] px-3 py-2 text-[11px] text-muted">
                Risk: familiar. The craft has to carry it.
              </div>
            </div>
          </Card>

          <Card className="relative overflow-hidden">
            <div className="absolute inset-x-0 top-0 h-24 bg-[linear-gradient(120deg,oklch(0.548_0.145_38),oklch(0.74_0.12_76))] opacity-90" />
            <div className="relative mt-10">
              <div className="flex items-center gap-3">
                <span className="inline-flex rounded-[10px] bg-[var(--surface)] p-2 shadow-[var(--shadow-2)]">
                  <span className="inline-flex" style={{ width: 34, height: 34 }}>
                    <svg width="34" height="34" viewBox="0 0 28 28" aria-hidden>
                      <rect width="28" height="28" rx="8" fill="oklch(0.548 0.145 38)" />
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
                </span>
                <div>
                  <h2
                    className="display text-[24px] font-normal tracking-[-0.012em] text-ink"
                    style={{ fontFamily: "var(--font-serif)" }}
                  >
                    Daftar
                  </h2>
                  <p className="text-[11.5px] text-muted">Direction B · ledger, notebook · terracotta + warm ink</p>
                </div>
              </div>
              <p className="mt-3 text-[12.5px] leading-relaxed text-ink-2">
                Warm and trustworthy. Inter for the interface, Instrument Serif for page titles and the marketing
                headline only. Paper-warm neutrals, terracotta accent, a stitched-spine ledger mark.
              </p>
              <div className="mt-3 flex items-center gap-2">
                {["oklch(0.548 0.145 38)", "oklch(0.735 0.12 76)", "oklch(0.25 0.018 55)", "oklch(0.973 0.007 85)"].map(
                  (color) => (
                    <span key={color} className="h-7 w-7 rounded-full border border-line" style={{ background: color }} />
                  ),
                )}
                <span className="ms-auto text-[10.5px] text-muted">Notion · Mercury influence</span>
              </div>
              <div className="mt-4 rounded-[10px] rounded-[10px] border border-line bg-[var(--surface-2)] px-3 py-2 text-[11px] text-muted">
                Risk: a serif must stay restrained, or the product reads like a blog.
              </div>
            </div>
          </Card>
        </div>
        <p className="mt-2 text-[11px] text-muted">
          Both directions use the same layout and components; only colour, display type and the mark change. Use the
          Nizam/Daftar chip in the top bar to compare.
        </p>
      </section>

      <section className="mb-6 grid gap-4 lg:grid-cols-2">
        <Card>
          <SectionTitle title="Colour tokens" hint="Semantic only — components never name a raw colour" />
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {swatches.map((swatch) => (
              <div key={swatch.name} className="overflow-hidden rounded-[10px] border border-line">
                <div className="h-10" style={{ background: `var(${swatch.name})` }} />
                <div className="bg-[var(--surface)] px-2 py-1.5">
                  <div className="text-[10.5px] font-medium text-ink">{swatch.label}</div>
                  <div className="truncate text-[9px] text-muted">{swatch.name}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            <Badge tone="good" dot>AA body text</Badge>
            <Badge tone="neutral">Focus ring 2 px</Badge>
            <Badge tone="neutral">OKLCH ramps</Badge>
            <Badge tone="neutral">Light = dark in effort</Badge>
          </div>
        </Card>

        <Card>
          <SectionTitle title="Type scale" hint="Inter variable · tabular figures for money" />
          <div className="mt-3 space-y-3">
            <div className="flex items-baseline justify-between gap-3 border-b border-line pb-2">
              <span className="display text-[30px] font-semibold tracking-[-0.03em] text-ink">Aa 30/32</span>
              <span className="text-[10.5px] text-muted">Page title</span>
            </div>
            <div className="flex items-baseline justify-between gap-3 border-b border-line pb-2">
              <span className="text-[19px] font-semibold tracking-[-0.02em] text-ink">Section 19</span>
              <span className="text-[10.5px] text-muted">Card heading</span>
            </div>
            <div className="flex items-baseline justify-between gap-3 border-b border-line pb-2">
              <span className="text-[13.5px] text-ink">Body 13.5 — the workhorse</span>
              <span className="text-[10.5px] text-muted">Body</span>
            </div>
            <div className="flex items-baseline justify-between gap-3 border-b border-line pb-2">
              <span className="text-[11.5px] uppercase tracking-[0.07em] text-muted">Label 11.5</span>
              <span className="text-[10.5px] text-muted">Eyebrow / table head</span>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <span className="tnum text-[26px] font-semibold tracking-[-0.03em] text-ink">AED 8,420.00</span>
              <span className="text-[10.5px] text-muted">Money, tabular</span>
            </div>
          </div>
          <p className="mt-3 text-[10.5px] leading-relaxed text-muted">
            Negative tracking above 18 px; 0 above 13 px. Minimum contrast 4.5:1 for text, 3:1 for boundaries.
          </p>
        </Card>
      </section>

      <section className="mb-6 grid gap-4 lg:grid-cols-3">
        <Card>
          <SectionTitle title="Radius" hint="Input 10 · card 16 · sheet 20 · pill 999" />
          <div className="mt-4 flex items-end gap-2">
            {[6, 10, 14, 20].map((radius) => (
              <div key={radius} className="flex-1">
                <div
                  className="h-12 border border-[var(--line-strong)] bg-[var(--surface-2)]"
                  style={{ borderRadius: radius }}
                />
                <div className="mt-1 text-center text-[10px] text-muted">{radius}px</div>
              </div>
            ))}
            <div className="flex-1">
              <div className="h-12 rounded-full border border-[var(--line-strong)] bg-[var(--surface-2)]" />
              <div className="mt-1 text-center text-[10px] text-muted">pill</div>
            </div>
          </div>
        </Card>
        <Card>
          <SectionTitle title="Depth" hint="Hairlines do most of the work" />
          <div className="mt-4 grid grid-cols-3 gap-2">
            {[1, 2, 3].map((level) => (
              <div
                key={level}
                className="grid h-12 place-items-center rounded-[10px] border border-line bg-[var(--surface)] text-[10px] text-muted"
                style={{ boxShadow: `var(--shadow-${level})` }}
              >
                shadow {level}
              </div>
            ))}
          </div>
          <p className="mt-2 text-[10.5px] text-muted">Shadows are low-opacity and layered, never a single blur.</p>
        </Card>
        <Card>
          <SectionTitle title="Spacing" hint="4 px base" />
          <div className="mt-4 flex items-end gap-1.5">
            {[4, 8, 12, 16, 20, 24, 32, 40].map((space) => (
              <div key={space} className="flex-1">
                <div className="rounded-[3px] bg-[var(--accent-soft)]" style={{ height: space * 1.2 }} />
                <div className="mt-1 text-center text-[9.5px] text-muted">{space}</div>
              </div>
            ))}
          </div>
        </Card>
      </section>

      <section className="mb-6 grid gap-4 lg:grid-cols-2">
        <Card>
          <SectionTitle title="Buttons" hint="One primary action per screen" />
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button variant="primary" icon={Plus}>New sale</Button>
            <Button>Secondary</Button>
            <Button variant="ghost" icon={Download}>Ghost</Button>
            <Button variant="danger" icon={Trash2}>Void</Button>
            <Button disabled>Disabled</Button>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button size="sm">Small</Button>
            <Button size="md">Medium</Button>
            <Button size="lg" variant="primary">Large</Button>
            <button className="icon-btn border border-line" aria-label="Icon button">
              <ChevronRight />
            </button>
          </div>
          <p className="mt-3 text-[10.5px] text-muted">36 px default, 44 px on phone and auth screens. 44 px minimum touch target.</p>
        </Card>

        <Card>
          <SectionTitle title="Badges and state" hint="Colour carries meaning, never decoration" />
          <div className="mt-4 flex flex-wrap gap-2">
            <Badge tone="neutral" dot>Draft</Badge>
            <Badge tone="good" dot>Paid</Badge>
            <Badge tone="warn" dot>Partially paid</Badge>
            <Badge tone="bad" dot>Overdue</Badge>
            <Badge tone="info" dot>Trialing</Badge>
            <Badge tone="accent">Most popular</Badge>
          </div>
          <div className="mt-5">
            <div className="label">Progress</div>
            <Progress value={0.56} />
            <div className="mt-3 flex items-center gap-2 text-[11.5px] text-ink-2">
              <Switch checked={switchOn} onChange={setSwitchOn} label="Sample switch" />
              Switch, {switchOn ? "on" : "off"}
            </div>
          </div>
          <div className="mt-5 flex items-center gap-3">
            <Avatar initials="AR" accent />
            <Avatar initials="FN" />
            <Avatar initials="BO" size={40} />
            <div className="flex gap-1">
              <span className="kbd">⌘K</span>
              <span className="kbd">N</span>
              <span className="kbd">esc</span>
            </div>
          </div>
        </Card>

        <Card>
          <SectionTitle title="Form fields" hint="Plain labels, one hint, errors beside the field" />
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Field label="Customer name" htmlFor="demo-name">
              <Input id="demo-name" defaultValue="Ahmed Raza" />
            </Field>
            <Field label="Amount" htmlFor="demo-amount" hint="AED, two decimals">
              <Input id="demo-amount" className="tnum" defaultValue="1,250.00" />
            </Field>
            <Field label="Email" htmlFor="demo-error" error="That email is already on this business.">
              <Input id="demo-error" defaultValue="ahmed@example" aria-invalid />
            </Field>
            <Field label="Payment method" htmlFor="demo-select">
              <select id="demo-select" className="input select">
                <option>Cash</option>
                <option>Card</option>
                <option>Bank transfer</option>
              </select>
            </Field>
          </div>
        </Card>

        <Card>
          <SectionTitle title="Segmented, banner and skeleton" hint="Skeletons match final layout" />
          <div className="mt-4">
            <Segmented
              options={[
                { value: "month", label: "Month" },
                { value: "quarter", label: "Quarter" },
                { value: "year", label: "Year" },
              ]}
              value={segment}
              onChange={setSegment}
            />
          </div>
          <div className="mt-4 flex items-start gap-2 rounded-[10px] border border-line bg-[var(--surface-2)] p-3">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--info)]" aria-hidden />
            <p className="text-[11.5px] leading-relaxed text-ink-2">
              This app needs an internet connection. Writes are never queued offline.
            </p>
          </div>
          <div className="mt-4 flex items-start gap-2 rounded-[10px] border border-[color-mix(in_oklab,var(--warn)_30%,var(--line))] bg-[var(--warn-soft)] p-3">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warn)]" aria-hidden />
            <p className="text-[11.5px] leading-relaxed text-ink-2">
              Invoice limit reached (5,000 / 5,000 this month). You can still view and export.
            </p>
          </div>
          <div className="mt-4 space-y-2">
            <div className="skeleton h-4 w-3/4" />
            <div className="skeleton h-3 w-1/2" />
            <div className="skeleton h-3 w-5/6" />
          </div>
        </Card>
      </section>

      <section className="mb-6 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card pad={false} className="overflow-hidden">
          <div className="flex items-center justify-between px-5 pb-3 pt-5">
            <SectionTitle title="Data table" hint="Sticky header · hairline rows · tabular money" />
            <Badge tone="neutral">Density: comfortable</Badge>
          </div>
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Sample data table">
            <table className="table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Category</th>
                  <th className="num">On hand</th>
                  <th className="num">Value</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ["Basmati Rice 5 kg", "Staples", "6 bag", "AED 204", "Low", "warn"],
                  ["Sunflower Oil 1 L", "Cooking", "48 bottle", "AED 456", "In stock", "good"],
                  ["Tea 400 g", "Beverages", "0 pack", "AED 0", "Out", "bad"],
                ].map((row) => (
                  <tr key={row[0]}>
                    <td className="strong">{row[0]}</td>
                    <td>{row[1]}</td>
                    <td className="num tnum">{row[2]}</td>
                    <td className="num tnum">{row[3]}</td>
                    <td>
                      <Badge tone={row[4] as "warn" | "good" | "bad"} dot>
                        {row[5]}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3 text-[11px] text-muted">
            <span className="flex items-center gap-1">
              <Package className="h-3 w-3" /> Tables become cards below 820 px
            </span>
            <span className="ms-auto">Row height 44 px</span>
          </div>
        </Card>

        <div className="space-y-4">
          <Card>
            <SectionTitle title="Stat card + sparkline" hint="Big number, small trend, quiet context" />
            <div className="mt-3 rounded-[12px] border border-line p-4">
              <div className="text-[12px] text-muted">Sales this month</div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="tnum text-[26px] font-semibold tracking-[-0.03em] text-ink">AED 84,250</span>
                <Badge tone="good">+12.4%</Badge>
              </div>
              <div className="mt-3">
                <Sparkline data={salesSpark} width={260} height={34} />
              </div>
            </div>
          </Card>
          <Card>
            <SectionTitle title="Donut" hint="Payment mix" />
            <div className="mt-2">
              <Donut data={paymentMix} centerLabel="Nov" centerValue={money(84_250_00, { compact: true })} size={132} />
            </div>
          </Card>
        </div>
      </section>

      <section className="mb-6 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <SectionTitle title="Charts" hint="Same tokens in both themes, no chart library chrome" />
          <div className="mt-4">
            <AreaChart labels={monthLabels} primary={revenueByMonth} secondary={expenseByMonth} height={200} />
          </div>
        </Card>
        <Card pad={false}>
          <EmptyState
            icon={Inbox}
            title="No products yet"
            body="Add your first product, or import a spreadsheet you already keep. You can always undo an import."
            action={
              <div className="flex gap-2">
                <Button size="sm" variant="primary" icon={Plus} onClick={() => toast("New product sheet opens")}>
                  Add product
                </Button>
                <Button size="sm" onClick={() => toast("Import wizard opens")}>
                  Import Excel
                </Button>
              </div>
            }
          />
        </Card>
      </section>

      <section className="mb-6 grid gap-4 lg:grid-cols-2">
        <Card>
          <SectionTitle title="Overlays and feedback" hint="Sheets on phone, dialogs for confirmation" />
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={() => setSheetOpen(true)}>Open sheet</Button>
            <Button onClick={() => setDialogOpen(true)}>Open dialog</Button>
            <Button onClick={() => toast("Invoice saved · ledger posted", { actionLabel: "Undo" })}>
              Show toast
            </Button>
          </div>
          <p className="mt-3 text-[10.5px] leading-relaxed text-muted">
            Sheets rise from the bottom with a 200 ms ease and respect <code>prefers-reduced-motion</code>. The toast
            carries undo only for reversible actions — never for money.
          </p>
        </Card>
        <Card>
          <SectionTitle title="Motion" hint="Fast enough to feel instant" />
          <ul className="mt-3 space-y-2 text-[11.5px] text-ink-2">
            <li className="flex items-center justify-between gap-2">
              <span>Hover, focus, colour</span>
              <span className="tnum text-muted">120–140 ms</span>
            </li>
            <li className="flex items-center justify-between gap-2">
              <span>Sheet, dialog, toast enter</span>
              <span className="tnum text-muted">170–200 ms</span>
            </li>
            <li className="flex items-center justify-between gap-2">
              <span>Progress fill</span>
              <span className="tnum text-muted">300 ms</span>
            </li>
            <li className="flex items-center justify-between gap-2">
              <span>Content skeleton shimmer</span>
              <span className="tnum text-muted">1.5 s loop</span>
            </li>
          </ul>
          <div className="mt-3 rounded-[10px] bg-[var(--surface-2)] p-3 text-[10.5px] leading-relaxed text-muted">
            Easing is a single cubic-bezier(0.22, 0.68, 0.28, 1). Nothing in the product UI runs longer than 200 ms
            except progress and deliberate loops.
          </div>
        </Card>
      </section>

      <section className="mb-6">
        <Card>
          <SectionTitle title="What influenced what" hint="Inspiration only — no brand, copy or exact layout copied" />
          <div className="mt-4 overflow-x-auto" tabIndex={0} role="region" aria-label="Reference influence table">
            <table className="table">
              <thead>
                <tr>
                  <th className="w-[140px]">Reference</th>
                  <th>What we took</th>
                  <th className="hidden md:table-cell">What we deliberately did not</th>
                </tr>
              </thead>
              <tbody>
                {references.map((entry) => (
                  <tr key={entry.site}>
                    <td className="strong align-top">{entry.site}</td>
                    <td className="align-top text-[12px] leading-relaxed">{entry.took}</td>
                    <td className="hidden align-top text-[11.5px] leading-relaxed text-muted md:table-cell">{entry.not}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </section>

      <section>
        <Card>
          <SectionTitle title="Component coverage" hint="40 primitives on the same tokens" />
          <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3 lg:grid-cols-5">
            {[
              "Button",
              "Icon button",
              "Input",
              "Money input",
              "Quantity stepper",
              "Select",
              "Combobox + quick-add",
              "Date picker",
              "Checkbox",
              "Switch",
              "Segmented",
              "Tabs",
              "Card",
              "Stat card",
              "Data table",
              "List row",
              "Badge",
              "Avatar",
              "Tooltip",
              "Popover",
              "Sheet",
              "Dialog",
              "Toast + undo",
              "Inline banner",
              "Skeleton",
              "Empty state",
              "Pagination",
              "Chart wrapper",
              "Progress meter",
              "Command palette",
              "Breadcrumb",
              "Page header",
              "Filter bar",
              "Stepper",
              "Dropzone",
              "Signature pad",
              "Money display",
              "Key hint",
              "Trial banner",
              "Status dot",
            ].map((name) => (
              <div key={name} className="flex items-center gap-1.5 text-[11px] text-ink-2">
                <Check className="h-3 w-3 shrink-0 text-[var(--good)]" aria-hidden />
                {name}
              </div>
            ))}
          </div>
          <p className="mt-3 text-[10.5px] text-muted">
            Phase 0 ships the primitives the eight screens need. Date picker, dropzone and signature pad are drawn from
            native inputs in this prototype and get their own components in Phase 1.
          </p>
        </Card>
      </section>

      <Sheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Receive payment"
        description="Sheet primitive — bottom on phone, centred raised card on desktop"
        footer={
          <div className="flex gap-2">
            <Button block onClick={() => setSheetOpen(false)}>Cancel</Button>
            <Button variant="primary" block onClick={() => { setSheetOpen(false); toast("Payment recorded"); }}>
              Record payment
            </Button>
          </div>
        }
      >
        <p className="text-[12.5px] leading-relaxed text-ink-2">
          Sheets keep the underlying screen visible, use a 200 ms rise, close on Escape and restore focus to the
          trigger. This is where receive-payment, add-item and quick-add live.
        </p>
      </Sheet>

      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} label="Confirm void">
        <div className="px-5 py-5">
          <h2 className="text-[14px] font-semibold text-ink">Void invoice INV-2026-0146?</h2>
          <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
            The invoice is not deleted. A reversing journal entry is posted and the invoice stays visible with a void
            status. This needs a reason and cannot be undone.
          </p>
          <div className="mt-4">
            <Field label="Reason" htmlFor="void-reason">
              <Input id="void-reason" placeholder="e.g. duplicate order" />
            </Field>
          </div>
          <div className="mt-4 flex gap-2">
            <Button block onClick={() => setDialogOpen(false)}>Keep invoice</Button>
            <Button
              variant="danger"
              block
              onClick={() => {
                setDialogOpen(false);
                toast("Invoice voided · reversing entry posted");
              }}
            >
              Void invoice
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
