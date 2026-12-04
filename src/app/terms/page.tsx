import type { Metadata } from "next";
import { LegalPage, LegalSection } from "@/components/legal";
import { t } from "@/lib/brand";
import { resolveBrand } from "@/server/settings/resolve";

/** ISR: the brand comes from the registry, refreshed every minute. */
export const revalidate = 60;

export const metadata: Metadata = {
  title: `${t("legal.terms.title")} — ${t("brand.name")}`,
  description: "Draft terms of service for the prototype. Not for publication.",
};

export default async function TermsPage() {
  const view = await resolveBrand();
  return (
    <LegalPage title={t("legal.terms.title")} updated={t("legal.terms.updated")} view={view}>
      <LegalSection heading="1. Who we are">
        <p>
          The service is operated by {view.legalName}. That entity name is a placeholder: the registered company,
          address and jurisdiction will be filled in before these terms are published.
        </p>
      </LegalSection>

      <LegalSection heading="2. What this is">
        <p>
          This is a prototype. It is not a live commercial service, no subscription is sold, and no payment is taken.
          Screens and data exist to review the product, not to run a real business.
        </p>
      </LegalSection>

      <LegalSection heading="3. Accounts">
        <p>
          When accounts are enabled, you will be responsible for the accuracy of the details you provide, for keeping
          your password and second factor secure, and for activity under your login. Access to a business is granted by
          membership, not by sharing a password.
        </p>
      </LegalSection>

      <LegalSection heading="4. Acceptable use">
        <p>
          Do not use the service to break the law, to store data you have no right to hold, to attempt to reach another
          business&apos;s records, or to interfere with the service&apos;s operation or security.
        </p>
      </LegalSection>

      <LegalSection heading="5. Subscriptions and refunds">
        <p>
          When billing is enabled, subscriptions will be sold in US dollars through a merchant of record that handles
          tax, receipts and refunds. Prices, plan limits and the refund window will be stated on the pricing page before
          any charge. Nothing on this prototype charges anyone.
        </p>
      </LegalSection>

      <LegalSection heading="6. Your data">
        <p>
          You keep ownership of your business records. The product will let you export them at any time, including on a
          read-only account after a subscription ends. Financial records are corrected by reversal, never by silent
          edits, because both you and your accountant need a history you can rely on.
        </p>
      </LegalSection>

      <LegalSection heading="7. Availability and liability">
        <p>
          The service needs an internet connection and has no offline mode. During the prototype it is provided as-is,
          with no uptime commitment and no liability for decisions made from it. Production terms will set out service
          levels, liability limits and the governing law of the registered entity.
        </p>
      </LegalSection>

      <LegalSection heading="8. Changes">
        <p>
          Material changes to these terms will be announced in the product before they take effect, with the date at
          the top of this page updated.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
