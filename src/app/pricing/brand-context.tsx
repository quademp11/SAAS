"use client";

import { createContext, useContext, type ReactNode } from "react";
import { brand as staticBrand } from "@/lib/brand";

/**
 * Pricing is a client page, so it cannot read platform settings itself. Its
 * server layout resolves the brand from the registry (revalidated every 60s)
 * and passes only the public support address here, as serializable props.
 */
const PricingBrandContext = createContext<{ supportEmail: string }>({
  supportEmail: staticBrand.supportEmail,
});

export function PricingBrandProvider({
  supportEmail,
  children,
}: {
  supportEmail: string;
  children: ReactNode;
}) {
  return <PricingBrandContext.Provider value={{ supportEmail }}>{children}</PricingBrandContext.Provider>;
}

export function usePricingBrand() {
  return useContext(PricingBrandContext);
}
