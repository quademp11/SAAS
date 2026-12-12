"use client";

import Link from "next/link";
import { ArrowRight, Plus, Store } from "lucide-react";
import { useEffect, useState } from "react";
import { LiveDashboard, type LiveBusiness } from "@/components/live-dashboard";
import { Button, Card, EmptyState, PageHeader } from "@/components/ui";
import { useActiveBusiness } from "@/lib/live-business";

export default function DashboardPage() {
  const { business: active, loading } = useActiveBusiness();
  const [live, setLive] = useState<LiveBusiness | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    if (!active) {
      if (!loading) setChecked(true);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/onboarding", { cache: "no-store" });
        if (!response.ok) return;
        const body = (await response.json()) as {
          onboarding?: { business: LiveBusiness & { onboardingCompletedAt: string | null } } | null;
        };
        const found = body.onboarding?.business;
        if (!cancelled && found?.onboardingCompletedAt) setLive(found);
      } catch {
        // Offline: the screen below says so instead of showing numbers we do not have.
      } finally {
        if (!cancelled) setChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [active, loading]);

  if (live) return <LiveDashboard business={live} />;

  if (loading || (active && !checked)) {
    return <p className="text-[12.5px] text-muted">Loading…</p>;
  }

  if (!active) {
    return (
      <>
        <PageHeader eyebrow="Dashboard" title="Your business, in one place" subtitle="Sign in to see your numbers." />
        <Card>
          <EmptyState
            icon={Store}
            title="No business yet"
            body="Create a business in a few steps, or sign in to the one you already have."
            action={
              <Link href="/onboarding">
                <Button variant="primary">Start setup</Button>
              </Link>
            }
          />
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Dashboard"
        title={active.name}
        subtitle="The numbers appear here as soon as you save your first sale."
        actions={
          <Link href="/sales/new">
            <Button variant="primary" icon={Plus}>
              New sale
            </Button>
          </Link>
        }
      />
      <Card>
        <EmptyState
          icon={Store}
          title="Nothing to show yet"
          body="This business has no sales, payments or expenses. Record the first sale and the dashboard fills itself."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Link href="/sales/new">
                <Button variant="primary" icon={Plus}>
                  Record a sale
                </Button>
              </Link>
              <Link href="/customers">
                <Button iconRight={ArrowRight}>Add a customer</Button>
              </Link>
            </div>
          }
        />
      </Card>
    </>
  );
}
