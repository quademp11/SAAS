import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { AdminActor } from "../../src/server/settings/store";
import { sessionFromToken, type AdminSession } from "./auth";

/**
 * In production the cookie is `__Host-` prefixed (Secure, host-only, Path=/);
 * on plain-http localhost browsers refuse that prefix, so development uses the
 * bare name. The session itself is identical.
 */
export function sessionCookieName(): string {
  return process.env.NODE_ENV === "production" ? "__Host-admin_session" : "admin_session";
}

export function sessionCookieOptions(expiresAt: Date) {
  return {
    name: sessionCookieName(),
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  };
}

export async function currentSession(): Promise<AdminSession | null> {
  const store = await cookies();
  const token = store.get(sessionCookieName())?.value;
  if (!token) return null;
  return sessionFromToken(token);
}

export async function requireAdmin(): Promise<AdminSession> {
  const session = await currentSession();
  if (!session) redirect("/login");
  return session;
}

/** The actor the settings engine verifies against the database. */
export function actorFor(session: AdminSession): AdminActor {
  return {
    adminUserId: session.adminUserId,
    sessionTokenHash: session.tokenHash,
    role: session.role,
    totpEnrolledAt:
      session.totpEnrolledAt instanceof Date
        ? session.totpEnrolledAt.toISOString()
        : session.totpEnrolledAt,
  };
}
