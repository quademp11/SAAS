import { resolveBrand } from "@/server/settings/resolve";
import { PricingBrandProvider } from "./brand-context";

/** ISR: a settings change shows on pricing within a minute, not a deploy. */
export const revalidate = 60;

export default async function PricingLayout({ children }: { children: React.ReactNode }) {
  const view = await resolveBrand();
  return <PricingBrandProvider supportEmail={view.supportEmail}>{children}</PricingBrandProvider>;
}
