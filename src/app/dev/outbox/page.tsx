import { notFound } from "next/navigation";
import { readOutbox } from "@/server/email/outbox";

/** Always rendered per request, so it never becomes a static build artefact. */
export const dynamic = "force-dynamic";

function linksIn(text: string): string[] {
  return text.match(/https?:\/\/[^\s]+/g) ?? [];
}

export default async function DevOutboxPage() {
  // Local development only. A production build answers 404 here.
  if (process.env.NODE_ENV === "production") notFound();

  const messages = await readOutbox();

  return (
    <main style={{ maxWidth: 760, margin: "0 auto", padding: "48px 24px", lineHeight: 1.6 }}>
      <h1 style={{ fontSize: 24, fontWeight: 700, marginBottom: 8 }}>Local email outbox</h1>
      <p style={{ color: "#6b7280", marginBottom: 8 }}>
        Development only. Every queued message the outbox provider wrote appears here with its link, so an
        account can be verified or a password reset without any email service.
      </p>
      <p style={{ color: "#6b7280", marginBottom: 32 }}>
        The queue is drained by the secret-protected worker at <code>POST /api/email/cron</code>, so a link
        appears here only after that call.
      </p>

      {messages.length === 0 ? (
        <p style={{ color: "#6b7280" }}>
          Nothing yet. Sign up, resend verification or request a password reset, then run the worker.
        </p>
      ) : (
        <ul style={{ display: "grid", gap: 16, listStyle: "none", padding: 0, margin: 0 }}>
          {messages.map((message) => (
            <li key={message.file} style={{ border: "1px solid #e5e7eb", borderRadius: 12, padding: 16 }}>
              <p style={{ margin: "0 0 4px", fontWeight: 600 }}>{message.subject}</p>
              <p style={{ margin: "0 0 12px", color: "#6b7280", fontSize: 14 }}>
                {message.to} · {message.template} · {message.sentAt || "unknown time"}
              </p>
              <ul style={{ margin: 0, paddingLeft: 20 }}>
                {linksIn(message.text).map((href) => (
                  <li key={href} style={{ wordBreak: "break-all" }}>
                    <a href={href}>{href}</a>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
