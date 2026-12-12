"use client";

import { useEffect, useState } from "react";

/** The signed-in user's active business, as the onboarding endpoint reports it. */
export type ActiveBusiness = {
  id: string;
  name: string;
  currency: string;
  country: string;
  role: string;
  trialEndsAt: string | null;
};

/**
 * One shared read of /api/onboarding for the screens added in 1b-ii. The cookie
 * is sent automatically; callers only ever see a business this user belongs to.
 */
export function useActiveBusiness() {
  const [business, setBusiness] = useState<ActiveBusiness | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/onboarding", { cache: "no-store" });
        if (!response.ok) return;
        const body = (await response.json()) as {
          onboarding?: { business?: Partial<ActiveBusiness> } | null;
        };
        const found = body.onboarding?.business;
        if (!cancelled && found?.id) {
          setBusiness({
            id: found.id,
            name: found.name ?? "",
            currency: found.currency ?? "AED",
            country: found.country ?? "",
            role: found.role ?? "owner",
            trialEndsAt: found.trialEndsAt ?? null,
          });
        }
      } catch {
        /* signed out or offline: the page shows its empty state */
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return { business, loading };
}
