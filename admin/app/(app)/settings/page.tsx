import Link from "next/link";
import { actorFor, requireAdmin } from "@/lib/session";
import { keyConfigured, listSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const session = await requireAdmin();
  const rows = await listSettings(actorFor(session));
  const groups = ["brand", "email"] as const;

  return (
    <>
      <div className="mb-5">
        <div className="eyebrow mb-1.5">Platform settings</div>
        <h1 className="display text-[26px] font-semibold tracking-[-0.028em]">Settings</h1>
        <p className="mt-1.5 max-w-[70ch] text-[13px] text-muted">
          The database value wins, then the environment, then the registry default. Secrets are masked here and
          never leave the server except as their last four characters.
        </p>
      </div>

      {!keyConfigured() ? (
        <div role="alert" className="mb-4 rounded-lg border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 text-[12.5px]">
          SETTINGS_ENCRYPTION_KEY is not set in this process. Secret rows can be listed but not read or written.
        </div>
      ) : null}

      {groups.map((group) => (
        <section key={group} className="mb-6" aria-labelledby={`${group}-heading`}>
          <h2 id={`${group}-heading`} className="mb-2 text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">
            {group === "brand" ? "Brand" : "Email delivery"}
          </h2>
          <div className="card overflow-hidden">
            <table className="w-full text-[12.5px]">
              <caption className="sr-only">{group === "brand" ? "Brand" : "Email delivery"} settings</caption>
              <thead>
                <tr className="border-b border-line text-left text-[11px] uppercase tracking-[0.06em] text-muted">
                  <th scope="col" className="px-4 py-2.5 font-medium">Setting</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Value</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Source</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows
                  .filter((row) => row.group === group)
                  .map((row) => (
                    <tr key={row.key} className="border-b border-line last:border-0">
                      <td className="px-4 py-3 align-top">
                        <div className="font-medium text-ink">{row.label}</div>
                        <div className="mt-0.5 text-[11.5px] text-muted">{row.description}</div>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {row.dangerous ? <span className="badge badge-warn">Dangerous</span> : null}
                          {row.requiredInProduction ? <span className="badge">Required in production</span> : null}
                          {row.isSecret ? <span className="badge">Encrypted</span> : null}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top font-mono text-[11.5px] text-ink-2">
                        {row.display.length > 90 ? `${row.display.slice(0, 90)}…` : row.display}
                        {row.version ? <div className="mt-0.5 text-[10.5px] text-muted">v{row.version}</div> : null}
                      </td>
                      <td className="px-4 py-3 align-top text-[11.5px] text-muted">{row.source}</td>
                      <td className="px-4 py-3 text-right align-top">
                        <Link href={`/settings/${row.key}`} className="btn btn-secondary btn-sm">
                          Edit<span className="sr-only"> {row.label}</span>
                        </Link>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </>
  );
}
