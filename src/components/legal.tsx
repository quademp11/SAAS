import Link from "next/link";
import type { ReactNode } from "react";
import { BrandMark, Wordmark } from "@/components/app-shell";
import { t } from "@/lib/brand";
import { isPlaceholderLegalEntity } from "@/lib/brand-env";
import type { BrandView } from "@/server/settings/resolve";

/**
 * Visible while the legal entity is still the placeholder. A production build
 * cannot ship with that placeholder (scripts/env-check.mjs), so this notice can
 * only appear in development or a deliberate non-production build.
 */
export function LegalDraftNotice({ legalName }: { legalName: string }) {
  if (!isPlaceholderLegalEntity(legalName)) return null;

  return (
    <div
      role="note"
      aria-label={t("legal.draft.title")}
      className="mt-5 rounded-[12px] border border-[color-mix(in_oklab,var(--warn)_45%,var(--line))] bg-[var(--warn-soft)] px-4 py-3"
    >
      <p className="text-[12px] font-semibold uppercase tracking-[0.07em] text-[var(--warn)]">
        {t("legal.draft.title")}
      </p>
      <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{t("legal.draft.body")}</p>
    </div>
  );
}

export function LegalPage({
  title,
  updated,
  view,
  children,
}: {
  title: string;
  updated: string;
  /** Resolved on the server from platform settings, not the build-time brand. */
  view: BrandView;
  children: ReactNode;
}) {
  return (
    <div className="min-h-dvh bg-[var(--bg)]">
      <header className="border-b border-line bg-[var(--surface)]">
        <div className="mx-auto flex h-[60px] max-w-[760px] items-center gap-2.5 px-4">
          <Link href="/dashboard" className="flex items-center gap-2.5">
            <BrandMark size={24} />
            <Wordmark />
          </Link>
          <Link href="/pricing" className="ms-auto text-[12px] font-medium text-muted hover:text-ink">
            {t("legal.back")}
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-[760px] px-4 pb-16 pt-10">
        <h1 className="display text-[30px] font-semibold tracking-[-0.03em] text-ink">{title}</h1>
        <p className="mt-1 text-[11.5px] text-muted">{updated}</p>

        <LegalDraftNotice legalName={view.legalName} />

        <div className="mt-7 space-y-6 text-[13px] leading-relaxed text-ink-2">{children}</div>

        <dl className="mt-10 grid gap-2 border-t border-line pt-5 text-[12px]">
          <div className="flex justify-between gap-4">
            <dt className="text-muted">{t("legal.entity.label")}</dt>
            <dd className="text-end text-ink">{view.legalName}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted">{t("legal.support.label")}</dt>
            <dd className="text-end">
              <a href={`mailto:${view.supportEmail}`} className="text-[var(--accent-soft-ink)] hover:underline">
                {view.supportEmail}
              </a>
            </dd>
          </div>
        </dl>
      </main>
    </div>
  );
}

export function LegalSection({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-[15px] font-semibold text-ink">{heading}</h2>
      <div className="mt-1.5 space-y-2">{children}</div>
    </section>
  );
}
