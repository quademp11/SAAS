import Link from "next/link";
import { goLiveChecklist } from "@/lib/golive";
import { requireAdmin } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function GoLivePage() {
  await requireAdmin();
  const items = await goLiveChecklist();
  const passed = items.filter((item) => item.ok).length;

  return (
    <>
      <div className="mb-5">
        <div className="eyebrow mb-1.5">Before real traffic</div>
        <h1 className="display text-[26px] font-semibold tracking-[-0.028em]">Go-live checklist</h1>
        <p className="mt-1.5 max-w-[70ch] text-[13px] text-muted">
          Derived from the active settings, the encryption key and recorded checks. Nothing here is a manual
          tick: run the check again if the state has changed.
        </p>
      </div>

      <div className="card card-pad mb-5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-[14px] font-semibold">
            {passed} of {items.length} ready
          </h2>
          <span className={`badge ${passed === items.length ? "badge-good" : "badge-warn"}`}>
            {passed === items.length ? "ready to go live" : "not ready"}
          </span>
        </div>
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={items.length}
          aria-valuenow={passed}
          aria-label="Go-live readiness"
          className="mt-3 h-1.5 overflow-hidden rounded-full bg-[var(--surface-3)]"
        >
          <div
            className="h-full rounded-full bg-[var(--good)]"
            style={{ width: `${(passed / items.length) * 100}%` }}
          />
        </div>
      </div>

      <ol className="space-y-2.5">
        {items.map((item) => (
          <li key={item.id} className="card card-pad">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h3 className="text-[13px] font-semibold">{item.label}</h3>
              <span className={`badge ${item.ok ? "badge-good" : "badge-bad"}`}>
                {item.ok ? "ready" : "blocked"}
              </span>
            </div>
            <p className="mt-1 text-[12px] text-muted">{item.detail}</p>
          </li>
        ))}
      </ol>

      <p className="mt-5 text-[11.5px] text-muted">
        Run the checks on <Link href="/checks" className="underline">Checks</Link>; edit values on{" "}
        <Link href="/settings" className="underline">Settings</Link>.
      </p>
    </>
  );
}
