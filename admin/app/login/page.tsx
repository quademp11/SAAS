import { redirect } from "next/navigation";
import { currentSession } from "@/lib/session";
import { loginAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  if (await currentSession()) redirect("/settings");
  const { error } = await searchParams;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[420px] flex-col justify-center px-4 py-10">
      <div className="mb-6">
        <div className="eyebrow mb-1.5">Platform administration</div>
        <h1 className="display text-[26px] font-semibold tracking-[-0.028em]">Sign in</h1>
        <p className="mt-1.5 text-[13px] text-muted">
          A password and a code from your authenticator app are both required, every time.
        </p>
      </div>

      {error ? (
        <div role="alert" className="mb-4 rounded-lg border border-[var(--bad)] bg-[var(--bad-soft)] px-3 py-2 text-[12.5px]">
          {error}
        </div>
      ) : null}

      <form action={loginAction} className="card card-pad space-y-4">
        <div>
          <label htmlFor="email" className="label">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            required
            className="input mt-1"
          />
        </div>
        <div>
          <label htmlFor="password" className="label">
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            className="input mt-1"
          />
        </div>
        <div>
          <label htmlFor="totp" className="label">
            6-digit code
          </label>
          <input
            id="totp"
            name="totp"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            required
            className="input mt-1 tracking-[0.3em]"
          />
          <p className="mt-1 text-[11.5px] text-muted">From your authenticator app. Never remembered.</p>
        </div>
        <button type="submit" className="btn btn-primary btn-block">
          Sign in
        </button>
      </form>

      <p className="mt-5 text-center text-[11.5px] text-muted">
        Five failed attempts lock this account and address for a period.
      </p>
    </main>
  );
}
