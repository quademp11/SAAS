import { login } from "../../src/server/auth/service";
import { createBusiness, requireContext } from "../../src/server/businesses";
import type { Db } from "../../src/server/db";
import type { PermissionContext } from "../../src/server/rbac";
import { PASSWORD, verifiedUser } from "./fixtures";

export type RouteOwner = {
  userId: string;
  email: string;
  businessId: string;
  ctx: PermissionContext;
  cookie: string;
};

export async function ownerForRoute(db: Db, name: string, currency = "AED"): Promise<RouteOwner> {
  const email = `${name.toLowerCase().replace(/[^a-z0-9]/g, "")}@example.test`;
  const user = await verifiedUser(db, email);
  const business = await createBusiness(db, user.userId, { name, currency, country: "AE" });
  const ctx = await requireContext(db, user.userId, business.id, "business.read");
  const session = await login(db, { email: user.email, password: PASSWORD });
  return {
    userId: user.userId,
    email: user.email,
    businessId: business.id,
    ctx,
    cookie: `session=${encodeURIComponent(session.token)}`,
  };
}

export async function cookieFor(db: Db, email: string): Promise<string> {
  const session = await login(db, { email, password: PASSWORD });
  return `session=${encodeURIComponent(session.token)}`;
}

export function routeRequest(path: string, cookie: string | null, method = "GET", body?: unknown): Request {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["content-type"] = "application/json";
  return new Request(`http://127.0.0.1:3100${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
