"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, Field, Input, SectionTitle } from "@/components/ui";

type SessionSummary = {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  ip: string | null;
  userAgent: string | null;
  current: boolean;
};

type Business = { id: string; name?: string; role?: string };

async function call(url: string, method: "GET" | "POST" | "DELETE", body?: unknown) {
  try {
    const response = await fetch(url, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown> & {
      error?: { message?: string };
    };
    if (!response.ok) return { ok: false as const, message: data.error?.message ?? "That did not work." };
    return { ok: true as const, data };
  } catch {
    return { ok: false as const, message: "We could not reach the server." };
  }
}

function when(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "unknown";
  return date.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
}

/* --------------------------------------------------------------- sessions */

export function SessionsPanel() {
  const router = useRouter();
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await call("/api/auth/sessions", "GET");
    if (!result.ok) {
      setError(result.message);
      setSessions([]);
      return;
    }
    setSessions((result.data.sessions as SessionSummary[]) ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function revoke(id: string) {
    setBusy(true);
    setError(null);
    const result = await call(`/api/auth/sessions/${id}`, "DELETE");
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setNotice("That device has been signed out.");
    await load();
  }

  async function signOutOthers() {
    setBusy(true);
    setError(null);
    const result = await call("/api/auth/sessions", "DELETE");
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    const revoked = Number(result.data.revoked ?? 0);
    setNotice(revoked === 0 ? "No other devices were signed in." : `${revoked} other device(s) signed out.`);
    await load();
  }

  async function signOut() {
    setBusy(true);
    await call("/api/auth/logout", "POST");
    router.push("/login");
    router.refresh();
  }

  return (
    <Card>
      <SectionTitle
        title="Where you are signed in"
        hint="Revoke anything you do not recognise."
        action={
          <Button size="sm" variant="secondary" onClick={signOutOthers} disabled={busy}>
            Sign out other devices
          </Button>
        }
      />

      {error ? (
        <p role="alert" className="mt-3 text-[12.5px] font-medium text-[var(--bad)]">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" aria-live="polite" className="mt-3 text-[12.5px] font-medium text-[var(--good)]">
          {notice}
        </p>
      ) : null}

      <ul className="mt-4 grid gap-2">
        {sessions === null ? <li className="text-[12.5px] text-muted">Loading sessions…</li> : null}
        {sessions?.length === 0 ? <li className="text-[12.5px] text-muted">No active sessions.</li> : null}
        {sessions?.map((session) => (
          <li
            key={session.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line px-3 py-2.5"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-[13px] font-medium text-ink">
                  {session.userAgent?.slice(0, 60) || "Unknown device"}
                </span>
                {session.current ? <Badge tone="good">This device</Badge> : null}
              </div>
              <div className="mt-0.5 text-[11.5px] text-muted">
                Last active {when(session.lastSeenAt)}
                {session.ip ? ` · ${session.ip}` : ""}
              </div>
            </div>
            {session.current ? (
              <Button size="sm" variant="ghost" onClick={signOut} disabled={busy}>
                Sign out
              </Button>
            ) : (
              <Button size="sm" variant="danger" onClick={() => revoke(session.id)} disabled={busy}>
                Revoke
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* -------------------------------------------------------------- businesses */

export function BusinessSwitcher() {
  const router = useRouter();
  const [businesses, setBusinesses] = useState<Business[] | null>(null);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void call("/api/businesses", "GET").then((result) => {
      if (!result.ok) {
        setError(result.message);
        setBusinesses([]);
        return;
      }
      const list = (result.data.businesses as Business[]) ?? [];
      setBusinesses(list);
      const cookie = document.cookie
        .split(";")
        .map((part) => part.trim())
        .find((part) => part.startsWith("business="));
      const stored = cookie ? decodeURIComponent(cookie.slice("business=".length)) : "";
      setSelected(list.some((item) => item.id === stored) ? stored : (list[0]?.id ?? ""));
    });
  }, []);

  function choose(id: string) {
    setSelected(id);
    document.cookie = `business=${encodeURIComponent(id)}; path=/; max-age=31536000; samesite=lax`;
    router.push("/dashboard");
  }

  return (
    <Card>
      <SectionTitle title="Your business" hint="Switching changes which business the app shows." />
      {error ? (
        <p role="alert" className="mt-3 text-[12.5px] font-medium text-[var(--bad)]">
          {error}
        </p>
      ) : null}
      {businesses === null ? <p className="mt-3 text-[12.5px] text-muted">Loading businesses…</p> : null}
      {businesses?.length === 0 ? (
        <p className="mt-3 text-[12.5px] text-muted">You are not a member of a business yet.</p>
      ) : null}
      {businesses && businesses.length > 0 ? (
        <Field label="Business" htmlFor="business-switcher" className="mt-3">
          <select
            id="business-switcher"
            className="input select"
            value={selected}
            onChange={(event) => choose(event.target.value)}
          >
            {businesses.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name ?? item.id}
                {item.role ? ` — ${item.role}` : ""}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
    </Card>
  );
}

/* --------------------------------------------------------------------- 2FA */

export function TwoFactorPanel() {
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  async function begin() {
    setBusy(true);
    setError(null);
    const result = await call("/api/auth/2fa/setup", "POST");
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setSecret(String(result.data.secret ?? ""));
  }

  async function confirm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = await call("/api/auth/2fa/confirm", "POST", { code });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setCodes((result.data.recoveryCodes as string[]) ?? []);
  }

  async function copyCodes() {
    if (!codes) return;
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopied(true);
    } catch {
      setError("Could not copy automatically. Select the codes and copy them by hand.");
    }
  }

  return (
    <Card>
      <SectionTitle
        title="Two-factor authentication"
        hint="A six-digit code from an authenticator app, plus ten single-use recovery codes."
      />

      {error ? (
        <p role="alert" className="mt-3 text-[12.5px] font-medium text-[var(--bad)]">
          {error}
        </p>
      ) : null}

      {codes ? (
        <div className="mt-4">
          <p role="status" className="text-[12.5px] font-medium text-[var(--good)]">
            Two-factor authentication is on. Save these recovery codes now — they are shown once.
          </p>
          <ul className="mt-3 grid grid-cols-2 gap-2" aria-label="Recovery codes">
            {codes.map((recovery) => (
              <li key={recovery} className="tnum rounded-md border border-line px-2.5 py-1.5 text-[12.5px] text-ink">
                {recovery}
              </li>
            ))}
          </ul>
          <Button className="mt-3" size="sm" variant="secondary" onClick={copyCodes}>
            {copied ? "Copied" : "Copy codes"}
          </Button>
        </div>
      ) : secret ? (
        <form className="mt-4" onSubmit={confirm} noValidate>
          <p className="text-[12.5px] text-muted">
            Add this secret to your authenticator app, then enter the six-digit code it shows.
          </p>
          <p className="mt-2 break-all rounded-md border border-line px-2.5 py-2 font-mono text-[12.5px] text-ink">
            {secret}
          </p>
          <Field label="Six-digit code" htmlFor="totp-code" className="mt-3">
            <Input
              id="totp-code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </Field>
          <Button className="mt-3" type="submit" variant="primary" disabled={busy}>
            {busy ? "Checking…" : "Turn on 2FA"}
          </Button>
        </form>
      ) : (
        <Button className="mt-4" variant="secondary" onClick={begin} disabled={busy}>
          {busy ? "Preparing…" : "Set up 2FA"}
        </Button>
      )}
    </Card>
  );
}
