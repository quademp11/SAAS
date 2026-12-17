"use client";

import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { BrandMark, Wordmark } from "@/components/app-shell";
import { Button, Field, Input, Progress, Switch } from "@/components/ui";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { COUNTRIES, findCountry, timezonesForCountry } from "@/domain/countries";
import { INDUSTRIES, findIndustry } from "@/domain/industry-templates";

type TaxRate = { name: string; rateBp: number; isDefault: boolean };

type State = {
  businessId: string | null;
  name: string;
  country: string;
  currency: string;
  timezone: string;
  taxInclusive: boolean;
  taxRates: TaxRate[];
  fiscalYearStartMonth: number;
  invoiceNumberFormat: string;
  dateFormat: string;
  numberFormat: string;
  industry: string;
  industryAnswers: Record<string, string>;
  sampleData: boolean;
  step: number;
  completedAt: string | null;
  trialEndsAt: string | null;
};

const STEPS = [
  { titleKey: "onboarding.steps.business", hintKey: "onboarding.steps.businessHint" },
  { titleKey: "onboarding.steps.money", hintKey: "onboarding.steps.moneyHint" },
  { titleKey: "onboarding.steps.industry", hintKey: "onboarding.steps.industryHint" },
  { titleKey: "onboarding.steps.sample", hintKey: "onboarding.steps.sampleHint" },
  { titleKey: "onboarding.steps.review", hintKey: "onboarding.steps.reviewHint" },
] as const;

const DATE_FORMATS = ["DD MMM YYYY", "DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD", "DD.MM.YYYY"];
const NUMBER_FORMATS = ["1,234.56", "1 234,56", "1.234,56", "1,23,456.78"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function defaultsFor(countryCode: string): Pick<
  State,
  | "currency"
  | "timezone"
  | "taxRates"
  | "fiscalYearStartMonth"
  | "invoiceNumberFormat"
  | "dateFormat"
  | "numberFormat"
> {
  const country = findCountry(countryCode);
  return {
    currency: country.currency,
    timezone: country.timezones[0]!.id,
    taxRates: country.taxRates.map((rate) => ({
      name: rate.name,
      rateBp: rate.rateBp,
      isDefault: Boolean(rate.isDefault),
    })),
    fiscalYearStartMonth: country.fiscalYearStartMonth,
    invoiceNumberFormat: country.invoiceNumberFormat,
    dateFormat: country.dateFormat,
    numberFormat: country.numberFormat,
  };
}

const INITIAL: State = {
  businessId: null,
  name: "",
  country: "AE",
  ...defaultsFor("AE"),
  taxInclusive: false,
  industry: "retail",
  industryAnswers: {},
  sampleData: true,
  step: 1,
  completedAt: null,
  trialEndsAt: null,
};

/** Everything the server draft stores. Step is saved separately on navigation. */
function draftSnapshot(state: State): string {
  return JSON.stringify({
    name: state.name,
    country: state.country,
    currency: state.currency,
    timezone: state.timezone,
    taxInclusive: state.taxInclusive,
    taxRates: state.taxRates,
    fiscalYearStartMonth: state.fiscalYearStartMonth,
    invoiceNumberFormat: state.invoiceNumberFormat,
    dateFormat: state.dateFormat,
    numberFormat: state.numberFormat,
    industry: state.industry,
    industryAnswers: state.industryAnswers,
    sampleData: state.sampleData,
  });
}

export default function OnboardingPage() {
  const [state, setState] = useState<State>(INITIAL);
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notSignedIn, setNotSignedIn] = useState(false);
  const [unverified, setUnverified] = useState(false);
  const [done, setDone] = useState(false);

  // Autosave: a trade chosen on step 3 used to live only in React state until
  // Continue was pressed, so closing the browser lost it. The debounced flush
  // persists every change and serialises overlapping saves (a new change while
  // one request is in flight is saved by the same loop afterwards).
  const snapshot = draftSnapshot(state);
  const latestSnapshot = useRef(snapshot);
  const savedSnapshot = useRef("");
  const stepRef = useRef(step);
  const flushing = useRef(false);
  const hydrated = useRef(false);
  latestSnapshot.current = snapshot;
  stepRef.current = step;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/onboarding", { cache: "no-store" });
        if (cancelled) return;
        if (response.status === 401) {
          setNotSignedIn(true);
          return;
        }
        const body = (await response.json()) as {
          onboarding?: {
            business: {
              id: string;
              name: string;
              country: string;
              currency: string;
              timezone: string;
              industry: string;
              taxInclusive: boolean;
              fiscalYearStartMonth: number;
              invoiceNumberFormat: string;
              dateFormat: string;
              numberFormat: string;
              onboardingStep: number;
              onboardingCompletedAt: string | null;
              trialEndsAt: string | null;
            };
            taxRates: { name: string; rateBp: number; isDefault: boolean }[];
            industryAnswers: Record<string, string>;
            sampleData: boolean;
          } | null;
        };
        const onboarding = body.onboarding;
        if (!onboarding) return;
        if (onboarding.business.onboardingCompletedAt) {
          setDone(true);
          return;
        }
        setState({
          businessId: onboarding.business.id,
          name: onboarding.business.name,
          country: onboarding.business.country,
          currency: onboarding.business.currency,
          timezone: onboarding.business.timezone,
          taxInclusive: onboarding.business.taxInclusive,
          taxRates: onboarding.taxRates.length
            ? onboarding.taxRates
            : defaultsFor(onboarding.business.country).taxRates,
          fiscalYearStartMonth: onboarding.business.fiscalYearStartMonth,
          invoiceNumberFormat: onboarding.business.invoiceNumberFormat,
          dateFormat: onboarding.business.dateFormat,
          numberFormat: onboarding.business.numberFormat,
          industry: onboarding.business.industry,
          industryAnswers: onboarding.industryAnswers,
          sampleData: onboarding.sampleData,
          step: onboarding.business.onboardingStep,
          completedAt: null,
          trialEndsAt: null,
        });
        setStep(Math.min(5, Math.max(1, onboarding.business.onboardingStep)));
        if (onboarding.business.name) setMessage(t("onboarding.resumeBody"));
      } catch {
        if (!cancelled) setError(t("onboarding.error"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function flushDraft() {
    // The first step needs a business name. Autosaving an empty one only puts
    // "Business name must be 1–120 characters" on screen before the user has
    // typed anything, so wait for a name; Continue still reports the error.
    if (state.name.trim().length === 0) return;
    if (flushing.current) return;
    flushing.current = true;
    try {
      while (latestSnapshot.current !== savedSnapshot.current) {
        const target = latestSnapshot.current;
        const businessId = await save(stepRef.current);
        if (!businessId) break;
        savedSnapshot.current = target;
      }
    } finally {
      flushing.current = false;
    }
  }

  useEffect(() => {
    if (loading || done) return;
    // Opening the wizard must not create a draft (or a business) on its own:
    // the first render after loading becomes the saved baseline.
    if (!hydrated.current) {
      hydrated.current = true;
      savedSnapshot.current = snapshot;
      return;
    }
    const timer = window.setTimeout(() => {
      void flushDraft();
    }, 700);
    return () => window.clearTimeout(timer);
    // flushDraft is stable enough for this effect: it reads refs, not values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, loading, done]);

  const template = useMemo(() => findIndustry(state.industry), [state.industry]);
  const country = useMemo(() => findCountry(state.country), [state.country]);

  function setCountry(code: string) {
    const defaults = defaultsFor(code);
    setState((current) => ({ ...current, country: code, ...defaults }));
  }

  function update(patch: Partial<State>) {
    setState((current) => ({ ...current, ...patch }));
  }

  function setRate(index: number, patch: Partial<TaxRate>) {
    setState((current) => ({
      ...current,
      taxRates: current.taxRates.map((rate, position) => (position === index ? { ...rate, ...patch } : rate)),
    }));
  }

  function makeDefault(index: number) {
    setState((current) => ({
      ...current,
      taxRates: current.taxRates.map((rate, position) => ({ ...rate, isDefault: position === index })),
    }));
  }

  function removeRate(index: number) {
    setState((current) => {
      if (current.taxRates.length <= 1) return current;
      const next = current.taxRates.filter((_, position) => position !== index);
      if (!next.some((rate) => rate.isDefault)) next[0] = { ...next[0]!, isDefault: true };
      return { ...current, taxRates: next };
    });
  }

  function addRate() {
    setState((current) => ({
      ...current,
      taxRates: [...current.taxRates, { name: "", rateBp: 0, isDefault: false }],
    }));
  }

  async function save(nextStep: number): Promise<string | null> {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/onboarding", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          businessId: state.businessId ?? undefined,
          name: state.name,
          country: state.country,
          currency: state.currency,
          timezone: state.timezone,
          taxInclusive: state.taxInclusive,
          taxRates: state.taxRates,
          fiscalYearStartMonth: state.fiscalYearStartMonth,
          invoiceNumberFormat: state.invoiceNumberFormat,
          dateFormat: state.dateFormat,
          numberFormat: state.numberFormat,
          industry: state.industry,
          industryAnswers: state.industryAnswers,
          sampleData: state.sampleData,
          step: nextStep,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        businessId?: string;
        error?: { message?: string };
      };
      if (!response.ok) {
        if (response.status === 403) setUnverified(true);
        setError(body.error?.message ?? t("onboarding.error"));
        return null;
      }
      setState((current) => ({ ...current, businessId: body.businessId ?? current.businessId, step: nextStep }));
      // A Back/Continue save already persisted this snapshot; without this the
      // autosave timer could fire afterwards and write the old step back.
      savedSnapshot.current = draftSnapshot(state);
      setMessage(t("onboarding.saved"));
      return body.businessId ?? null;
    } catch {
      setError(t("onboarding.error"));
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function next() {
    if (step === 1 && state.name.trim().length === 0) {
      setError(t("onboarding.business.name"));
      return;
    }
    if (step === 5) {
      await finish();
      return;
    }
    const businessId = await save(step + 1);
    if (businessId) setStep((current) => Math.min(5, current + 1));
  }

  async function finish() {
    const businessId = await save(5);
    if (!businessId) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/onboarding/${businessId}/complete`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          country: state.country,
          currency: state.currency,
          timezone: state.timezone,
          taxInclusive: state.taxInclusive,
          taxRates: state.taxRates,
          fiscalYearStartMonth: state.fiscalYearStartMonth,
          invoiceNumberFormat: state.invoiceNumberFormat,
          dateFormat: state.dateFormat,
          numberFormat: state.numberFormat,
          industry: state.industry,
          industryAnswers: state.industryAnswers,
          sampleData: state.sampleData,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        trialEndsAt?: string;
        error?: { message?: string };
      };
      if (!response.ok) {
        setError(body.error?.message ?? t("onboarding.error"));
        return;
      }
      update({ completedAt: new Date().toISOString(), trialEndsAt: body.trialEndsAt ?? null });
      setDone(true);
    } catch {
      setError(t("onboarding.error"));
    } finally {
      setSaving(false);
    }
  }

  if (notSignedIn) {
    return (
      <MessagePage title={t("onboarding.needAccount")}>
        <Link href="/login">
          <Button variant="primary">Sign in</Button>
        </Link>
      </MessagePage>
    );
  }

  if (unverified) {
    return (
      <MessagePage title={t("onboarding.needVerify")}>
        <Link href="/account">
          <Button variant="primary">Account</Button>
        </Link>
      </MessagePage>
    );
  }

  if (done) {
    const businessName = state.name || "Your business";
    const ends = state.trialEndsAt ? new Date(state.trialEndsAt) : null;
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
          <h1 className="display mt-5 text-[30px] font-semibold tracking-[-0.03em] text-ink">
            {t("onboarding.done.title")}
          </h1>
          <p className="mx-auto mt-2 max-w-[42ch] text-[13px] leading-relaxed text-muted">
            {t("onboarding.done.body", { business: businessName })}
          </p>
          <div className="mt-6 flex flex-col gap-2 sm:flex-row">
            <Link href="/dashboard" className="flex-1">
              <Button variant="primary" size="lg" block iconRight={ArrowRight}>
                {t("onboarding.done.dashboard")}
              </Button>
            </Link>
            <Link href="/pricing" className="flex-1">
              <Button size="lg" block>
                {t("onboarding.done.plans")}
              </Button>
            </Link>
          </div>
          {ends ? (
            <p className="mt-5 text-[10.5px] text-muted">
              {t("onboarding.done.trialEnds", { date: ends.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: state.timezone }) })}
            </p>
          ) : null}
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--bg)]">
      <header className="flex h-[60px] shrink-0 items-center gap-2.5 border-b border-line bg-[var(--surface)] px-4 lg:px-6">
        <BrandMark />
        <Wordmark />
        <span className="ms-2 hidden text-[11.5px] text-muted sm:inline">{t("onboarding.eyebrow")}</span>
        <Link href="/dashboard" className="ms-auto text-[12px] font-medium text-muted hover:text-ink">
          {t("onboarding.saveExit")}
        </Link>
      </header>

      <div className="mx-auto flex w-full max-w-[980px] flex-1 flex-col gap-6 px-4 py-6 lg:flex-row lg:gap-10 lg:px-8 lg:py-10">
        <aside className="lg:w-[236px] lg:shrink-0">
          <div className="mb-2 flex items-center justify-between lg:hidden">
            <span className="text-[11.5px] font-medium text-ink-2">
              {t("onboarding.stepOf", { current: step, total: STEPS.length })}
            </span>
            <span className="text-[11.5px] text-muted">{t(STEPS[step - 1]!.titleKey)}</span>
          </div>
          <Progress value={step / STEPS.length} className="lg:hidden" />

          <ol className="mt-5 hidden space-y-1 lg:block">
            {STEPS.map((entry, index) => {
              const position = index + 1;
              const complete = position < step;
              const current = position === step;
              return (
                <li key={entry.titleKey}>
                  <div className={cn("flex gap-3 rounded-[10px] px-2.5 py-2.5", current && "bg-[var(--surface-2)]")}>
                    <span
                      className={cn(
                        "mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[10px] font-semibold",
                        complete && "border-transparent bg-[var(--accent)] text-[var(--accent-ink)]",
                        current && "border-[var(--accent)] text-[var(--accent-soft-ink)]",
                        !complete && !current && "border-[var(--line-strong)] text-muted",
                      )}
                    >
                      {complete ? <Check className="h-3 w-3" aria-hidden /> : position}
                    </span>
                    <span>
                      <span className={cn("block text-[12.5px]", current ? "font-semibold text-ink" : "font-medium text-ink-2")}>
                        {t(entry.titleKey)}
                      </span>
                      <span className="block text-[10.5px] text-muted">{t(entry.hintKey)}</span>
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        </aside>

        <main className="min-w-0 flex-1">
          <div className="card p-5 lg:p-7">
            {loading ? <p className="text-[12.5px] text-muted">Loading…</p> : null}

            {!loading && step === 1 ? (
              <div className="rise">
                <h1 className="display text-[24px] font-semibold tracking-[-0.028em] text-ink">
                  {t("onboarding.business.title")}
                </h1>
                <p className="mt-1 text-[12.5px] text-muted">{t("onboarding.business.subtitle")}</p>
                <div className="mt-6 grid gap-4">
                  <Field label={t("onboarding.business.name")} htmlFor="business-name">
                    <Input
                      id="business-name"
                      className="input-lg"
                      value={state.name}
                      maxLength={120}
                      onChange={(event) => update({ name: event.target.value })}
                      placeholder={t("onboarding.business.namePlaceholder")}
                      required
                    />
                  </Field>
                  <Field label={t("onboarding.business.country")} htmlFor="country" hint={t("onboarding.business.countryHint")}>
                    <select
                      id="country"
                      className="input input-lg select"
                      value={state.country}
                      onChange={(event) => setCountry(event.target.value)}
                    >
                      {COUNTRIES.map((entry) => (
                        <option key={entry.code} value={entry.code}>
                          {t(entry.nameKey as never)}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                {state.country === "SA" ? (
                  <p
                    role="note"
                    className="mt-5 rounded-[10px] border border-line bg-[var(--warn-soft)] p-3 text-[11px] leading-relaxed text-ink-2"
                  >
                    {t("onboarding.business.saudiNotice")}
                  </p>
                ) : null}
                <p className="mt-5 rounded-[10px] bg-[var(--surface-2)] p-3 text-[11px] leading-relaxed text-muted">
                  {t("onboarding.business.offline")}
                </p>
              </div>
            ) : null}

            {!loading && step === 2 ? (
              <div className="rise">
                <h1 className="display text-[24px] font-semibold tracking-[-0.028em] text-ink">
                  {t("onboarding.money.title")}
                </h1>
                <p className="mt-1 text-[12.5px] text-muted">
                  {t("onboarding.money.subtitle", { country: t(country.nameKey as never) })}
                </p>

                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <Field label={t("onboarding.money.currency")} htmlFor="currency" hint={t("onboarding.money.currencyHint")}>
                    <select
                      id="currency"
                      className="input select"
                      value={state.currency}
                      onChange={(event) => update({ currency: event.target.value })}
                    >
                      {[...new Set([state.currency, ...COUNTRIES.map((entry) => entry.currency)])].map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={t("onboarding.money.timezone")} htmlFor="timezone" hint={t("onboarding.money.timezoneHint")}>
                    <select
                      id="timezone"
                      className="input select"
                      value={state.timezone}
                      onChange={(event) => update({ timezone: event.target.value })}
                    >
                      {timezonesForCountry(state.country).map((zone) => (
                        <option key={zone.id} value={zone.id}>
                          {zone.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>

                <fieldset className="mt-5">
                  <legend className="mb-1.5 block text-[12px] font-medium text-ink-2">
                    {t("onboarding.money.taxMode")}
                  </legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {[
                      { value: false, label: t("onboarding.money.exclusive") },
                      { value: true, label: t("onboarding.money.inclusive") },
                    ].map((option) => (
                      <label
                        key={String(option.value)}
                        className={cn(
                          "flex cursor-pointer items-center gap-2 rounded-[10px] border p-3 text-[12px]",
                          state.taxInclusive === option.value
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-ink"
                            : "border-line bg-[var(--surface)] text-ink-2",
                        )}
                      >
                        <input
                          type="radio"
                          name="tax-mode"
                          checked={state.taxInclusive === option.value}
                          onChange={() => update({ taxInclusive: option.value })}
                        />
                        {option.label}
                      </label>
                    ))}
                  </div>
                </fieldset>

                <div className="mt-5">
                  <div className="mb-1.5 text-[12px] font-medium text-ink-2">{t("onboarding.money.rates")}</div>
                  <p className="mb-2 text-[10.5px] text-muted">{t("onboarding.money.ratesHint")}</p>
                  <div className="space-y-2">
                    {state.taxRates.map((rate, index) => (
                      <div key={index} className="grid grid-cols-[1fr_92px_auto] items-end gap-2">
                        <Field label={t("onboarding.money.rateName")} htmlFor={`rate-name-${index}`}>
                          <Input
                            id={`rate-name-${index}`}
                            value={rate.name}
                            maxLength={40}
                            onChange={(event) => setRate(index, { name: event.target.value })}
                          />
                        </Field>
                        <Field label={t("onboarding.money.ratePercent")} htmlFor={`rate-bp-${index}`}>
                          <Input
                            id={`rate-bp-${index}`}
                            className="tnum"
                            inputMode="decimal"
                            value={String(rate.rateBp / 100)}
                            onChange={(event) => {
                              const percent = Number(event.target.value.replace(",", "."));
                              setRate(index, { rateBp: Number.isFinite(percent) ? Math.round(percent * 100) : 0 });
                            }}
                          />
                        </Field>
                        <div className="flex items-center gap-1 pb-1">
                          <label className="flex items-center gap-1 text-[10.5px] text-muted">
                            <input
                              type="radio"
                              name="default-rate"
                              checked={rate.isDefault}
                              onChange={() => makeDefault(index)}
                            />
                            {t("onboarding.money.defaultRate")}
                          </label>
                          <button
                            type="button"
                            className="icon-btn h-7 w-7"
                            onClick={() => removeRate(index)}
                            disabled={state.taxRates.length <= 1}
                            aria-label={`${t("onboarding.money.removeRate")} ${rate.name || index + 1}`}
                          >
                            <span aria-hidden>×</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <Button className="mt-2" size="sm" onClick={addRate}>
                    {t("onboarding.money.addRate")}
                  </Button>
                </div>

                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <Field label={t("onboarding.money.fiscalYear")} htmlFor="fiscal-year">
                    <select
                      id="fiscal-year"
                      className="input select"
                      value={String(state.fiscalYearStartMonth)}
                      onChange={(event) => update({ fiscalYearStartMonth: Number(event.target.value) })}
                    >
                      {MONTHS.map((month, index) => (
                        <option key={month} value={String(index + 1)}>
                          {month}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field
                    label={t("onboarding.money.invoiceFormat")}
                    htmlFor="invoice-format"
                    hint={t("onboarding.money.invoiceFormatHint")}
                  >
                    <Input
                      id="invoice-format"
                      value={state.invoiceNumberFormat}
                      maxLength={40}
                      onChange={(event) => update({ invoiceNumberFormat: event.target.value })}
                    />
                  </Field>
                  <Field label={t("onboarding.money.dateFormat")} htmlFor="date-format">
                    <select
                      id="date-format"
                      className="input select"
                      value={state.dateFormat}
                      onChange={(event) => update({ dateFormat: event.target.value })}
                    >
                      {DATE_FORMATS.map((format) => (
                        <option key={format} value={format}>
                          {format}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={t("onboarding.money.numberFormat")} htmlFor="number-format">
                    <select
                      id="number-format"
                      className="input select"
                      value={state.numberFormat}
                      onChange={(event) => update({ numberFormat: event.target.value })}
                    >
                      {NUMBER_FORMATS.map((format) => (
                        <option key={format} value={format}>
                          {format}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
              </div>
            ) : null}

            {!loading && step === 3 ? (
              <div className="rise">
                <h1 className="display text-[24px] font-semibold tracking-[-0.028em] text-ink">
                  {t("onboarding.industry.title")}
                </h1>
                <p className="mt-1 text-[12.5px] text-muted">{t("onboarding.industry.subtitle")}</p>

                <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
                  {INDUSTRIES.map((entry) => {
                    const active = state.industry === entry.id;
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => update({ industry: entry.id, industryAnswers: {} })}
                        aria-pressed={active}
                        className={cn(
                          "flex items-start gap-3 rounded-[13px] border p-3.5 text-start transition-colors",
                          active
                            ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                            : "border-line bg-[var(--surface)] hover:border-[var(--line-strong)]",
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-[12.5px] font-semibold text-ink">{t(entry.labelKey as never)}</span>
                          <span className="block text-[10.5px] leading-relaxed text-muted">
                            {t(entry.descriptionKey as never)}
                          </span>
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

                {template.questions.length > 0 ? (
                  <div className="mt-5 rounded-[12px] border border-line bg-[var(--surface-2)] p-4">
                    <div className="text-[11.5px] font-semibold text-ink">
                      {t("onboarding.industry.questions", { industry: t(template.labelKey as never) })}
                    </div>
                    <div className="mt-3 grid gap-3">
                      {template.questions.map((question) => {
                        const value = state.industryAnswers[question.id] ?? "";
                        if (question.kind === "boolean") {
                          return (
                            <div key={question.id} className="flex items-center justify-between gap-3">
                              <span className="text-[12px] text-ink-2">{t(question.labelKey as never)}</span>
                              <div className="flex gap-1.5">
                                {[
                                  { value: "yes", label: t("onboarding.industry.yes") },
                                  { value: "no", label: t("onboarding.industry.no") },
                                ].map((option) => (
                                  <button
                                    key={option.value}
                                    type="button"
                                    aria-pressed={value === option.value}
                                    onClick={() =>
                                      update({
                                        industryAnswers: { ...state.industryAnswers, [question.id]: option.value },
                                      })
                                    }
                                    className={cn(
                                      "rounded-[7px] border px-2.5 py-1 text-[11.5px]",
                                      value === option.value
                                        ? "border-[var(--accent)] bg-[var(--surface)] font-semibold text-ink"
                                        : "border-line text-muted",
                                    )}
                                  >
                                    {option.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        }
                        return (
                          <Field key={question.id} label={t(question.labelKey as never)} htmlFor={`q-${question.id}`}>
                            <select
                              id={`q-${question.id}`}
                              className="input select"
                              value={value}
                              onChange={(event) =>
                                update({
                                  industryAnswers: { ...state.industryAnswers, [question.id]: event.target.value },
                                })
                              }
                            >
                              <option value="">—</option>
                              {question.options?.map((option) => (
                                <option key={option.value} value={option.value}>
                                  {t(option.labelKey as never)}
                                </option>
                              ))}
                            </select>
                          </Field>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                <p className="mt-4 text-[11px] text-muted">{t("onboarding.industry.templateNote")}</p>
              </div>
            ) : null}

            {!loading && step === 4 ? (
              <div className="rise">
                <h1 className="display text-[24px] font-semibold tracking-[-0.028em] text-ink">
                  {t("onboarding.sample.title")}
                </h1>
                <p className="mt-1 text-[12.5px] text-muted">{t("onboarding.sample.subtitle")}</p>

                <div className="mt-6 flex items-start justify-between gap-4 rounded-[13px] border border-line p-4">
                  <div className="flex gap-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[9px] bg-[var(--accent-soft)] text-[var(--accent-soft-ink)]">
                      <Sparkles className="h-4 w-4" aria-hidden />
                    </span>
                    <div>
                      <div className="text-[12.5px] font-semibold text-ink">{t("onboarding.sample.toggle")}</div>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                        {state.sampleData ? t("onboarding.sample.on") : t("onboarding.sample.off")}
                      </p>
                    </div>
                  </div>
                  <Switch
                    checked={state.sampleData}
                    onChange={(checked) => update({ sampleData: checked })}
                    label={t("onboarding.sample.toggle")}
                  />
                </div>
                <p className="mt-3 text-[10.5px] leading-relaxed text-muted">{t("onboarding.sample.realNote")}</p>
              </div>
            ) : null}

            {!loading && step === 5 ? (
              <div className="rise">
                <h1 className="display text-[24px] font-semibold tracking-[-0.028em] text-ink">
                  {t("onboarding.review.title")}
                </h1>
                <p className="mt-1 text-[12.5px] text-muted">{t("onboarding.review.subtitle")}</p>

                <dl className="mt-6 space-y-2 rounded-[13px] border border-line bg-[var(--surface-2)] p-4 text-[12px]">
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">{t("onboarding.review.business")}</dt>
                    <dd className="font-medium text-ink">{state.name || "—"}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">{t("onboarding.review.trade")}</dt>
                    <dd className="text-ink">{t(template.labelKey as never)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">{t("onboarding.review.country")}</dt>
                    <dd className="text-ink">
                      {t(country.nameKey as never)} · {state.currency}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">{t("onboarding.review.tax")}</dt>
                    <dd className="text-end text-ink">
                      {state.taxRates
                        .map((rate) => `${rate.name} ${rate.rateBp / 100}%`)
                        .join(" · ")}
                      {state.taxInclusive ? ` · ${t("onboarding.money.inclusive")}` : ""}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">{t("onboarding.review.trial")}</dt>
                    <dd className="text-ink">{t("onboarding.review.trialValue")}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">{t("onboarding.sample.toggle")}</dt>
                    <dd className="text-ink">{state.sampleData ? t("onboarding.industry.yes") : t("onboarding.industry.no")}</dd>
                  </div>
                </dl>

                <p className="mt-3 text-[10.5px] leading-relaxed text-muted">{t("onboarding.review.terms")}</p>
              </div>
            ) : null}

            {error ? (
              <p role="alert" className="mt-4 rounded-[9px] bg-[var(--bad-soft)] px-3 py-2 text-[11.5px] text-[var(--bad)]">
                {error}
              </p>
            ) : null}
            {message && !error ? (
              <p role="status" className="mt-4 text-[11px] text-muted">
                {message}
              </p>
            ) : null}

            <div className="mt-7 flex items-center justify-between gap-3 border-t border-line pt-4">
              <Button
                variant="ghost"
                icon={ArrowLeft}
                onClick={() => setStep((current) => Math.max(1, current - 1))}
                disabled={step === 1 || saving}
              >
                {t("onboarding.back")}
              </Button>
              <div className="flex items-center gap-3">
                <span className="hidden text-[10.5px] text-muted sm:inline">
                  {step === 5 ? t("onboarding.review.trialValue") : t("onboarding.stepOf", { current: step, total: STEPS.length })}
                </span>
                <Button variant="primary" onClick={next} disabled={saving || loading}>
                  {saving ? t("onboarding.saving") : step === 5 ? t("onboarding.finish") : t("onboarding.next")}
                  {!saving ? <ArrowRight className="h-4 w-4" aria-hidden /> : null}
                </Button>
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

function MessagePage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-[var(--bg)]">
      <header className="flex h-[64px] items-center gap-2.5 border-b border-line bg-[var(--surface)] px-5">
        <BrandMark />
        <Wordmark />
      </header>
      <main className="mx-auto max-w-[520px] px-5 py-14 text-center">
        <h1 className="display text-[24px] font-semibold text-ink">{title}</h1>
        <div className="mt-6 flex justify-center">{children}</div>
      </main>
    </div>
  );
}
