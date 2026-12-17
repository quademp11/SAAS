import Link from "next/link";
import { notFound } from "next/navigation";
import { publishAction, rollbackAction } from "@/app/actions";
import { actorFor, requireAdmin } from "@/lib/session";
import { settingDetail } from "@/lib/settings";
import { SETTINGS, isSettingKey, type SettingKey } from "@shared/server/settings/registry";

export const dynamic = "force-dynamic";

type DiffLine = { text: string; kind: "same" | "removed" | "added" };

/** Line diff between two versions, small enough to keep local and readable. */
function diffLines(before: string, after: string): DiffLine[] {
  const beforeLines = before.split("\n");
  const afterLines = after.split("\n");
  const remaining = new Map<string, number>();
  for (const line of afterLines) remaining.set(line, (remaining.get(line) ?? 0) + 1);
  const lines: DiffLine[] = [];
  for (const line of beforeLines) {
    const count = remaining.get(line) ?? 0;
    if (count > 0) {
      remaining.set(line, count - 1);
      lines.push({ text: line, kind: "same" });
    } else {
      lines.push({ text: line, kind: "removed" });
    }
  }
  for (const line of afterLines) {
    const count = remaining.get(line) ?? 0;
    if (count > 0) {
      remaining.set(line, count - 1);
      lines.push({ text: line, kind: "added" });
    }
  }
  return lines;
}

function status(message: { published?: string; rolledBack?: string; error?: string } | undefined) {
  if (!message) return null;
  const text =
    message.error ??
    (message.published
      ? `Published as v${message.published}. The product app picks it up within two seconds.`
      : message.rolledBack
        ? `Rolled back: published as v${message.rolledBack}.`
        : null);
  if (!text) return null;
  return (
    <div
      role={message.error ? "alert" : "status"}
      className="mb-4 rounded-lg border px-3 py-2 text-[12.5px]"
      style={{
        borderColor: message.error ? "var(--bad)" : "var(--good)",
        background: message.error ? "var(--bad-soft)" : "var(--good-soft)",
      }}
    >
      {text}
    </div>
  );
}

export default async function SettingPage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: Promise<{ published?: string; rolledBack?: string; error?: string }>;
}) {
  const session = await requireAdmin();
  const { key } = await params;
  if (!isSettingKey(key)) notFound();
  const { definition, current, resolved, history, recentCheck, ring } = await settingDetail(
    actorFor(session),
    key as SettingKey,
  );
  const flash = await searchParams;

  const newest = history[0];
  const previous = history[1];
  const diff =
    newest && previous && !newest.isSecret ? diffLines(previous.display, newest.display) : [];

  const resolveError = resolved && "error" in resolved ? resolved.error : null;
  const inputValue = definition.scope === "secret"
    ? ""
    : typeof resolved?.value === "boolean"
      ? String(resolved.value)
      : (resolved?.value ?? "") === null
        ? ""
        : String(resolved?.value ?? "");

  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-4 text-[12px] text-muted">
        <Link href="/settings" className="hover:text-ink">Settings</Link>
        <span aria-hidden> / </span>
        <span>{definition.label}</span>
      </nav>

      {status(flash)}

      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="display text-[24px] font-semibold tracking-[-0.025em]">{definition.label}</h1>
          <p className="mt-1 max-w-[70ch] text-[12.5px] text-muted">{definition.description}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {definition.dangerous ? <span className="badge badge-warn">Dangerous</span> : null}
          {definition.requiredInProduction ? <span className="badge">Required in production</span> : null}
          <span className="badge badge-neutral">{definition.scope}</span>
          {definition.check ? (
            <span className={`badge ${recentCheck ? "badge-good" : "badge-bad"}`}>
              {definition.check}: {recentCheck ? "passed in the last 24h" : "no recent pass"}
            </span>
          ) : null}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="card card-pad" aria-labelledby="current-heading">
          <h2 id="current-heading" className="text-[14px] font-semibold">Current value</h2>
          <dl className="mt-3 space-y-2 text-[12.5px]">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Resolved from</dt>
              <dd className="font-mono text-[11.5px]">
                {definition.scope === "secret"
                  ? current?.kind === "secret" && current.set
                    ? "database"
                    : "unset"
                  : resolved?.source}
                {resolveError ? " · unresolved" : ""}
                {current?.version ? ` · v${current.version}` : resolved?.version ? ` · v${resolved.version}` : ""}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Value</dt>
              <dd className="font-mono text-[11.5px]">
                {definition.scope === "secret"
                  ? current?.kind === "secret" && current.set
                    ? `•••• ${current.last4 ?? ""}`
                    : "not set"
                  : inputValue || "not set"}
              </dd>
            </div>
            {resolveError ? (
              <div role="alert" className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-2 py-1.5 text-[11.5px]">
                {resolveError}
              </div>
            ) : null}
            {definition.scope === "secret" && !ring ? (
              <div role="alert" className="rounded-md border border-[var(--warn)] bg-[var(--warn-soft)] px-2 py-1.5">
                SETTINGS_ENCRYPTION_KEY is not set here, so this secret cannot be read or rewritten.
              </div>
            ) : null}
          </dl>

          <form action={publishAction} className="mt-4 space-y-3">
            <input type="hidden" name="key" value={definition.key} />
            <div>
              <label htmlFor="value" className="label">
                {definition.kind === "secret" ? "New secret value" : "New value"}
              </label>
              {definition.kind === "boolean" ? (
                <select id="value" name="value" className="input mt-1" defaultValue={inputValue || "false"}>
                  <option value="false">off</option>
                  <option value="true">on</option>
                </select>
              ) : definition.kind === "enum" && definition.values ? (
                <select id="value" name="value" className="input mt-1" defaultValue={inputValue}>
                  {definition.values.map((value) => (
                    <option key={value} value={value}>{value}</option>
                  ))}
                </select>
              ) : definition.kind === "secret" ? (
                <input
                  id="value"
                  name="value"
                  type="password"
                  autoComplete="new-password"
                  required
                  className="input mt-1"
                  aria-describedby="value-hint"
                />
              ) : (
                <input id="value" name="value" type="text" required defaultValue={inputValue} className="input mt-1" />
              )}
              {definition.kind === "secret" ? (
                <p id="value-hint" className="mt-1 text-[11px] text-muted">
                  Encrypted before it is stored. It is never shown again, only its last four characters.
                </p>
              ) : null}
            </div>
            <div>
              <label htmlFor="reason" className="label">Reason for the change</label>
              <input id="reason" name="reason" required minLength={5} className="input mt-1" aria-describedby="reason-hint" />
              <p id="reason-hint" className="mt-1 text-[11px] text-muted">Recorded in the audit trail.</p>
            </div>
            {definition.dangerous ? (
              <label className="flex items-start gap-2 text-[12px]">
                <input type="checkbox" name="confirm" className="mt-0.5" />
                <span>
                  I understand this changes a URL or sender domain used by real users and email.
                  {definition.check ? ` It needs a passing ${definition.check} from the last 24 hours.` : ""}
                </span>
              </label>
            ) : null}
            <button type="submit" className="btn btn-primary btn-sm">Publish</button>
          </form>
        </section>

        <section className="card card-pad" aria-labelledby="history-heading">
          <h2 id="history-heading" className="text-[14px] font-semibold">Version history</h2>
          {history.length === 0 ? (
            <p className="mt-2 text-[12.5px] text-muted">No versions yet: the environment or the default is in use.</p>
          ) : (
            <ol className="mt-3 space-y-2.5">
              {history.map((row, index) => (
                <li key={row.version} className="rounded-md border border-line px-3 py-2 text-[12px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">v{row.version}{index === 0 ? " · current" : ""}</span>
                    <span className="text-[11px] text-muted">{new Date(row.at).toLocaleString("en-GB", { timeZone: "UTC" })}</span>
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-muted">{row.reason}</div>
                  <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-ink-2">{row.display}</pre>
                  {index > 0 ? (
                    <form action={rollbackAction} className="mt-1.5">
                      <input type="hidden" name="key" value={definition.key} />
                      <input type="hidden" name="toVersion" value={row.version} />
                      <button type="submit" className="btn btn-secondary btn-sm">
                        Roll back to v{row.version}
                      </button>
                    </form>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      {diff.length > 0 ? (
        <section className="card card-pad mt-5" aria-labelledby="diff-heading">
          <h2 id="diff-heading" className="text-[14px] font-semibold">What changed in v{newest?.version}</h2>
          <p className="mt-1 text-[11.5px] text-muted">Compared with v{previous?.version}.</p>
          <ul className="mt-2 space-y-0.5 font-mono text-[11.5px]">
            {diff.map((line, index) => (
              <li
                key={`${index}-${line.kind}`}
                className={
                  line.kind === "added"
                    ? "bg-[var(--good-soft)] px-2 text-ink"
                    : line.kind === "removed"
                      ? "bg-[var(--bad-soft)] px-2 text-ink"
                      : "px-2 text-muted"
                }
              >
                <span aria-hidden>{line.kind === "added" ? "+ " : line.kind === "removed" ? "- " : "  "}</span>
                <span className="sr-only">{line.kind === "same" ? "unchanged" : line.kind}</span>
                {line.text}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <p className="mt-5 text-[11.5px] text-muted">
        Why this value wins: {SETTINGS[definition.key as SettingKey].fallbackEnv
          ? `database, then ${SETTINGS[definition.key as SettingKey].fallbackEnv}, then the registry default.`
          : "database, then the registry default; it has no environment fallback."}
      </p>
    </>
  );
}
