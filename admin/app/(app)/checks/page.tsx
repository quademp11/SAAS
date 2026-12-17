import { checkSenderAction, checkUrlsAction, providerCheckAction, testEmailAction } from "@/app/actions";
import { actorFor, requireAdmin } from "@/lib/session";
import { emailRuntime, recentCheckRows, senderDomainOf } from "@/lib/settings";

export const dynamic = "force-dynamic";

function Flash({ searchParams }: { searchParams: Record<string, string | undefined> }) {
  const result = searchParams.urls ?? searchParams.domain ?? searchParams.provider ?? searchParams.email;
  if (!result) return null;
  const passed = result === "pass";
  return (
    <div
      role={passed ? "status" : "alert"}
      className="mb-4 rounded-lg border px-3 py-2 text-[12.5px]"
      style={{
        borderColor: passed ? "var(--good)" : "var(--bad)",
        background: passed ? "var(--good-soft)" : "var(--bad-soft)",
      }}
    >
      <strong className="font-semibold">{passed ? "Passed." : "Not passed."}</strong>{" "}
      {searchParams.detail ?? "Recorded in platform_setting_checks."}
    </div>
  );
}

export default async function ChecksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireAdmin();
  actorFor(session);
  const flash = await searchParams;
  const config = await emailRuntime().catch(() => null);
  const checks = await recentCheckRows(10);
  const domain = config ? senderDomainOf(config.emailFrom) : "";

  return (
    <>
      <div className="mb-5">
        <div className="eyebrow mb-1.5">Evidence</div>
        <h1 className="display text-[26px] font-semibold tracking-[-0.028em]">Checks</h1>
        <p className="mt-1.5 max-w-[70ch] text-[13px] text-muted">
          Each run is recorded with its time and result. A dangerous setting needs a pass from the last 24 hours
          before it can be published.
        </p>
      </div>

      <Flash searchParams={flash} />

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card card-pad" aria-labelledby="urls-heading">
          <h2 id="urls-heading" className="text-[14px] font-semibold">URL reachability</h2>
          <p className="mt-1 text-[12px] text-muted">
            HEAD requests to the app URL, the auth callback and the webhook. Any response below 500 counts as
            reachable.
          </p>
          <form action={checkUrlsAction} className="mt-3">
            <button type="submit" className="btn btn-primary btn-sm">Run URL check</button>
          </form>
        </section>

        <section className="card card-pad" aria-labelledby="email-heading">
          <h2 id="email-heading" className="text-[14px] font-semibold">Email delivery</h2>
          {!config ? (
            <div role="alert" className="mt-2 rounded-md border border-[var(--bad)] bg-[var(--bad-soft)] px-3 py-2 text-[12px]">
              The email configuration cannot resolve in this process (a production-required email setting has no
              database version or environment value). Set it on the Settings screen, then reload.
            </div>
          ) : null}
          <dl className="mt-2 space-y-1 text-[12px]">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Provider</dt>
              <dd className="font-mono text-[11.5px]">{config?.provider ?? "unresolved"}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Sandbox</dt>
              <dd className="font-mono text-[11.5px]">{config ? (config.sandbox ? "on" : "off") : "unresolved"}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Outbox directory</dt>
              <dd className="font-mono text-[11.5px]">{config?.outboxDir || "not set"}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">API key</dt>
              <dd className="font-mono text-[11.5px]">{config?.apiKeyPresent ? "stored" : "not set"}</dd>
            </div>
          </dl>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <form action={providerCheckAction}>
              <button type="submit" className="btn btn-secondary btn-sm">Check provider credentials</button>
            </form>
          </div>
          <form action={testEmailAction} className="mt-3 space-y-2 border-t border-line pt-3">
            <label htmlFor="to" className="label">Send a test message to</label>
            <input
              id="to"
              name="to"
              type="email"
              required
              defaultValue={config?.emailFrom ?? ""}
              className="input"
            />
            <button type="submit" className="btn btn-primary btn-sm">Send test email</button>
            <p className="text-[11px] text-muted">
              Only the file outbox is exercised in this build; a real provider is not contacted.
            </p>
          </form>
        </section>

        <section className="card card-pad" aria-labelledby="domain-heading">
          <h2 id="domain-heading" className="text-[14px] font-semibold">Sender domain (read-only)</h2>
          <p className="mt-1 text-[12px] text-muted">
            From address domain: <span className="font-mono text-[11.5px]">{domain || "none"}</span>
          </p>
          <div className="mt-2 rounded-md border border-line bg-[var(--surface-2)] px-3 py-2 text-[11.5px] text-ink-2">
            <p>
              This app does not query DNS. SPF, DKIM and DMARC are not fetched or verified here, and the file
              outbox cannot prove a sending domain.
            </p>
            <p className="mt-1">
              Until a real provider is configured and its dashboard shows the domain as verified, the Go-live
              checklist keeps this item failed.
            </p>
          </div>
          <form action={checkSenderAction} className="mt-3">
            <button type="submit" className="btn btn-secondary btn-sm">Record sender-domain status</button>
          </form>
        </section>

        <section className="card card-pad" aria-labelledby="recent-heading">
          <h2 id="recent-heading" className="text-[14px] font-semibold">Recent checks</h2>
          {checks.length === 0 ? (
            <p className="mt-2 text-[12px] text-muted">No check has run yet.</p>
          ) : (
            <table className="mt-2 w-full text-[11.5px]">
              <caption className="sr-only">The ten most recent checks</caption>
              <thead>
                <tr className="text-left text-[10.5px] uppercase tracking-[0.06em] text-muted">
                  <th scope="col" className="py-1 font-medium">Setting</th>
                  <th scope="col" className="py-1 font-medium">When</th>
                  <th scope="col" className="py-1 font-medium">Result</th>
                </tr>
              </thead>
              <tbody>
                {checks.map((row, index) => (
                  <tr key={`${row.key}-${index}`} className="border-t border-line align-top">
                    <td className="py-1.5 font-mono">{row.key}</td>
                    <td className="py-1.5 text-muted">{new Date(row.ran_at).toLocaleString("en-GB", { timeZone: "UTC" })}</td>
                    <td className="py-1.5">
                      <span className={`badge ${row.ok ? "badge-good" : "badge-bad"}`}>
                        {row.ok ? "pass" : "fail"}
                      </span>
                      <div className="mt-0.5 max-w-[38ch] text-muted">{row.detail}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </>
  );
}
