"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Field, Input } from "@/components/ui";

/* ------------------------------------------------------------------ utils */

type PostResult = { ok: true; data: Record<string, unknown> } | { ok: false; message: string };

async function post(url: string, body: unknown): Promise<PostResult> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown> & {
      error?: { message?: string };
    };
    if (!response.ok) {
      return { ok: false, message: data.error?.message ?? "That did not work. Please try again." };
    }
    return { ok: true, data };
  } catch {
    return { ok: false, message: "We could not reach the server. Check your connection and try again." };
  }
}

function FormMessage({ tone, children }: { tone: "error" | "success"; children: ReactNode }) {
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      aria-live={tone === "error" ? "assertive" : "polite"}
      className={
        tone === "error"
          ? "mb-4 rounded-lg border border-[var(--bad)]/40 bg-[var(--bad-soft)] px-3 py-2 text-[12.5px] font-medium text-[var(--bad)]"
          : "mb-4 rounded-lg border border-[var(--good)]/40 bg-[var(--good-soft)] px-3 py-2 text-[12.5px] font-medium text-[var(--good)]"
      }
    >
      {children}
    </p>
  );
}

/* ----------------------------------------------------------------- signup */

export function SignupForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = await post("/api/auth/signup", { email, password });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setSent(true);
  }

  if (sent) {
    return (
      <div>
        <h1 className="display text-[24px] font-semibold tracking-[-0.02em] text-ink">Check your inbox</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          We sent a verification link to <span className="font-medium text-ink">{email}</span>. Open it to finish
          setting up your account.
        </p>
        <p className="mt-4 text-[12.5px] text-muted">
          Working locally? The link is also listed in the{" "}
          <Link className="font-medium text-[var(--accent-soft-ink)] underline" href="/dev/outbox">
            local email outbox
          </Link>
          .
        </p>
        <Link className="btn btn-secondary btn-block mt-6" href="/login">
          Go to sign in
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <h1 className="display text-[24px] font-semibold tracking-[-0.02em] text-ink">Create your account</h1>
      <p className="mb-6 mt-1.5 text-[13px] text-muted">One email and a password. No card needed.</p>

      {error ? <FormMessage tone="error">{error}</FormMessage> : null}

      <div className="grid gap-4">
        <Field label="Email" htmlFor="signup-email" hint="We use this to verify your account.">
          <Input
            id="signup-email"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </Field>
        <Field label="Password" htmlFor="signup-password" hint="A long password you do not use anywhere else.">
          <Input
            id="signup-password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
      </div>

      <Button className="mt-6" type="submit" variant="primary" size="lg" block disabled={busy}>
        {busy ? "Creating account…" : "Create account"}
      </Button>

      <p className="mt-4 text-center text-[12.5px] text-muted">
        Already have an account?{" "}
        <Link className="font-medium text-[var(--accent-soft-ink)] underline" href="/login">
          Sign in
        </Link>
      </p>
    </form>
  );
}

/* ------------------------------------------------------------------ login */

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = await post("/api/auth/login", { email, password, ...(totp.trim() ? { totp: totp.trim() } : {}) });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    router.push("/account");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <h1 className="display text-[24px] font-semibold tracking-[-0.02em] text-ink">Sign in</h1>
      <p className="mb-6 mt-1.5 text-[13px] text-muted">Welcome back.</p>

      {error ? <FormMessage tone="error">{error}</FormMessage> : null}

      <div className="grid gap-4">
        <Field label="Email" htmlFor="login-email">
          <Input
            id="login-email"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </Field>
        <Field label="Password" htmlFor="login-password">
          <Input
            id="login-password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
        <Field
          label="Authenticator code (only if 2FA is on)"
          htmlFor="login-totp"
          hint="Six digits, or one of your recovery codes."
        >
          <Input
            id="login-totp"
            name="totp"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={totp}
            onChange={(event) => setTotp(event.target.value)}
          />
        </Field>
      </div>

      <div className="mt-2 text-right">
        <Link className="text-[12.5px] font-medium text-[var(--accent-soft-ink)] underline" href="/forgot-password">
          Forgot your password?
        </Link>
      </div>

      <Button className="mt-4" type="submit" variant="primary" size="lg" block disabled={busy}>
        {busy ? "Signing in…" : "Sign in"}
      </Button>

      <p className="mt-4 text-center text-[12.5px] text-muted">
        New here?{" "}
        <Link className="font-medium text-[var(--accent-soft-ink)] underline" href="/signup">
          Create an account
        </Link>
      </p>
    </form>
  );
}

/* ---------------------------------------------------------- verify email */

export function VerifyEmailPanel() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const [state, setState] = useState<"working" | "done" | "error">("working");
  const [message, setMessage] = useState("");
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!token) {
      setState("error");
      setMessage("This link is missing its code. Open the link from your email again, or request a new one.");
      return;
    }
    void post("/api/auth/verify-email", { token }).then((result) => {
      if (result.ok) {
        setState("done");
      } else {
        setState("error");
        setMessage(result.message);
      }
    });
  }, [token]);

  return (
    <div>
      <h1 className="display text-[24px] font-semibold tracking-[-0.02em] text-ink">Confirm your email</h1>
      <div className="mt-4" aria-live="polite">
        {state === "working" ? <p className="text-[13px] text-muted">Checking your link…</p> : null}
        {state === "done" ? (
          <FormMessage tone="success">Your email is confirmed. You can sign in now.</FormMessage>
        ) : null}
      </div>
      {state === "error" ? (
        <>
          <FormMessage tone="error">{message}</FormMessage>
          <Link className="btn btn-secondary btn-block mt-2" href="/login">
            Back to sign in
          </Link>
        </>
      ) : null}
      {state === "done" ? (
        <Link className="btn btn-primary btn-block mt-2" href="/login">
          Sign in
        </Link>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------- forgot password */

export function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = await post("/api/auth/password-reset/request", { email });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setSent(true);
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <h1 className="display text-[24px] font-semibold tracking-[-0.02em] text-ink">Reset your password</h1>
      <p className="mb-6 mt-1.5 text-[13px] text-muted">
        Enter your email and we will send a link to choose a new password.
      </p>

      {error ? <FormMessage tone="error">{error}</FormMessage> : null}
      {sent ? (
        <FormMessage tone="success">
          If an account exists for that address, a reset link is on its way. It expires in 30 minutes.
        </FormMessage>
      ) : null}

      <Field label="Email" htmlFor="forgot-email">
        <Input
          id="forgot-email"
          name="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </Field>

      <Button className="mt-6" type="submit" variant="primary" size="lg" block disabled={busy}>
        {busy ? "Sending…" : "Send reset link"}
      </Button>

      <p className="mt-4 text-center text-[12.5px] text-muted">
        <Link className="font-medium text-[var(--accent-soft-ink)] underline" href="/login">
          Back to sign in
        </Link>
      </p>
    </form>
  );
}

/* -------------------------------------------------------- reset password */

export function ResetPasswordForm() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password !== confirm) {
      setError("The two passwords do not match.");
      return;
    }
    setBusy(true);
    setError(null);
    const result = await post("/api/auth/password-reset/confirm", { token, password });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setDone(true);
  }

  if (done) {
    return (
      <div>
        <h1 className="display text-[24px] font-semibold tracking-[-0.02em] text-ink">Password changed</h1>
        <p className="mt-2 text-[13px] text-muted">
          Every device has been signed out. Sign in with your new password.
        </p>
        <Link className="btn btn-primary btn-block mt-6" href="/login">
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <h1 className="display text-[24px] font-semibold tracking-[-0.02em] text-ink">Choose a new password</h1>
      <p className="mb-6 mt-1.5 text-[13px] text-muted">Signing in everywhere else will be ended.</p>

      {error ? <FormMessage tone="error">{error}</FormMessage> : null}

      <div className="grid gap-4">
        <Field label="New password" htmlFor="reset-password">
          <Input
            id="reset-password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
        <Field label="Confirm new password" htmlFor="reset-confirm">
          <Input
            id="reset-confirm"
            name="confirm"
            type="password"
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
        </Field>
      </div>

      <Button className="mt-6" type="submit" variant="primary" size="lg" block disabled={busy}>
        {busy ? "Saving…" : "Save new password"}
      </Button>
    </form>
  );
}
