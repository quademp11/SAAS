import type { Metadata } from "next";
import { LegalPage, LegalSection } from "@/components/legal";
import { t } from "@/lib/brand";
import { resolveBrand } from "@/server/settings/resolve";

/** ISR: the brand comes from the registry, refreshed every minute. */
export const revalidate = 60;

export const metadata: Metadata = {
  title: `${t("legal.privacy.title")} — ${t("brand.name")}`,
  description: "Draft privacy notice for the prototype. Not for publication.",
};

export default async function PrivacyPage() {
  // Resolved per request from platform settings; see docs/platform-settings.md.
  const view = await resolveBrand();
  return (
    <LegalPage title={t("legal.privacy.title")} updated={t("legal.privacy.updated")} view={view}>
      <LegalSection heading="1. Who is responsible">
        <p>
          {view.legalName} is the placeholder controller for this prototype. The registered entity, address and data
          protection contact will be confirmed before publication. Questions can go to {view.supportEmail}.
        </p>
      </LegalSection>

      <LegalSection heading="2. What this prototype collects">
        <p>
          The prototype stores mock business data in the browser and nothing else. There is no sign-up, no analytics
          script, no advertising pixel and no third-party embed on these screens. The only browser storage is the theme
          preference you choose.
        </p>
      </LegalSection>

      <LegalSection heading="3. What the product will collect">
        <p>
          When accounts are enabled: your name, email address and password hash; the business details you enter; the
          records you create (customers, products, invoices, payments, expenses); session metadata such as IP address,
          device and last-seen time; and an audit trail of who changed what. Passwords are stored only as a slow hash.
          Second-factor secrets are stored encrypted and never displayed again after setup.
        </p>
      </LegalSection>

      <LegalSection heading="4. Why we process it">
        <p>
          To provide the service you asked for, to keep your business&apos;s records accurate, to secure accounts, to
          meet tax and accounting obligations, and to support you when you ask. We do not sell personal data and do not
          use business records to train advertising profiles.
        </p>
      </LegalSection>

      <LegalSection heading="5. Cookies">
        <p>
          A session cookie keeps you signed in; it is HttpOnly, Secure and SameSite=Lax. There are no advertising
          cookies. The prototype itself stores only your light/dark choice.
        </p>
      </LegalSection>

      <LegalSection heading="6. Sharing">
        <p>
          A named list of subprocessors — hosting, database, email delivery, payments and error monitoring — will be
          published here with what each one receives. Payments will be handled by a merchant of record, so card details
          never reach this application. Data is disclosed to authorities only where legally required, and the request is
          logged.
        </p>
      </LegalSection>

      <LegalSection heading="7. Retention and export">
        <p>
          Business records are kept while the account exists and for the period tax law requires afterwards. You can
          export everything at any time, including on a read-only account. Deleting a business is a deliberate,
          confirmed action with a recovery window, and financial records are reversed rather than rewritten.
        </p>
      </LegalSection>

      <LegalSection heading="8. Your rights">
        <p>
          You can ask for access, correction, export, restriction or deletion of your personal data, and object to
          processing. Write to {view.supportEmail}. If your request concerns records inside a business you do not own,
          the business owner is the controller and we will route the request to them.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
