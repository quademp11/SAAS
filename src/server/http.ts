import { NextResponse } from "next/server";
import type { Db } from "./db";
import {
  AppError,
  ForbiddenError,
  TooManyRequestsError,
  UnauthenticatedError,
  ValidationError,
} from "./errors";
import { sessionFromToken, type SessionUser } from "./auth/service";
import { requireContext } from "./businesses";
import type { Permission, PermissionContext } from "./rbac";

export const SESSION_COOKIE = "session";

export function streamBytes(bytes: Uint8Array, chunkSize = 64 * 1024): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        controller.enqueue(bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
      }
      controller.close();
    },
  });
}

export function json(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: { "cache-control": "no-store" } });
}

export function errorResponse(error: unknown): NextResponse {
  if (error instanceof AppError) {
    const response = json({ error: { code: error.code, message: error.message } }, error.status);
    if (error instanceof TooManyRequestsError) {
      response.headers.set("retry-after", String(error.retryAfterSeconds));
    }
    return response;
  }
  console.error("unhandled request error", error);
  return json({ error: { code: "internal_error", message: "Something went wrong" } }, 500);
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = (await request.json()) as unknown;
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new ValidationError("Expected a JSON object");
    }
    return body as Record<string, unknown>;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new ValidationError("Expected a JSON body");
  }
}

export function stringField(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || value.trim() === "") throw new ValidationError(`${key} is required`);
  return value.trim();
}

export function optionalString(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/**
 * Proxy trust lives in its own module with no imports, because the
 * instrumentation hook reads it and must not pull in `pg`.
 */
export { proxyTrustProblems, trustProxy } from "./proxy-trust";
import { trustProxy } from "./proxy-trust";

/**
 * Mutations must come from our own origin (or a non-browser client that sends
 * no Origin). The session cookie is SameSite=Lax as a second layer.
 *
 * The Origin is compared with the Host the client actually sent, not with
 * `request.url`: the framework reconstructs that URL and in development it says
 * `localhost` even when the browser opened `127.0.0.1`, which refused every real
 * browser mutation with a 403.
 *
 * `x-forwarded-host` and `x-forwarded-proto` are used only when TRUSTED_PROXY
 * is on (the staging Caddy sets both). Without it they are ignored, so a
 * request that forges them cannot make a foreign Origin look same-origin.
 */
export function assertSameOrigin(request: Request, env: Record<string, string | undefined> = process.env): void {
  const origin = request.headers.get("origin");
  if (!origin) return;

  const proxied = trustProxy(env);
  const forwardedHost = proxied ? request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() : undefined;
  const host = forwardedHost || request.headers.get("host");
  const forwardedProto = proxied ? request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() : undefined;
  const protocol = forwardedProto || new URL(request.url).protocol.replace(":", "");

  if (!host || origin.toLowerCase() !== `${protocol}://${host}`.toLowerCase()) {
    throw new ForbiddenError("Cross-origin request refused");
  }
}

export function sessionToken(request: Request): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) return decodeURIComponent(rest.join("="));
  }
  return null;
}

export async function requireSession(db: Db, request: Request): Promise<SessionUser> {
  const token = sessionToken(request);
  if (!token) throw new UnauthenticatedError();
  const session = await sessionFromToken(db, token);
  if (!session) throw new UnauthenticatedError("Your session has expired; sign in again");
  return session.user;
}

export async function requireBusiness(
  db: Db,
  request: Request,
  businessId: string,
  permission: Permission,
): Promise<PermissionContext> {
  const user = await requireSession(db, request);
  return requireContext(db, user.id, businessId, permission);
}

export function setSessionCookie(response: NextResponse, token: string, expiresAt: Date): NextResponse {
  response.cookies.set({
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
  return response;
}

export function clearSessionCookie(response: NextResponse): NextResponse {
  response.cookies.set({
    name: SESSION_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return response;
}

/**
 * The client's address for rate limiting and audit rows. `x-forwarded-for` is
 * believed only behind a trusted proxy, for the same reason as above: anyone
 * can send it, and a forged value would let one client spend another's limit.
 */
export function clientIp(request: Request, env: Record<string, string | undefined> = process.env): string | null {
  if (!trustProxy(env)) return null;
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() ?? null;
  return null;
}
