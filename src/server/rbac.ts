/**
 * Permissions, built-in roles and the endpoint policy table.
 *
 * Every route handler resolves its policy from ENDPOINT_POLICIES; a handler
 * without an entry fails the permission-matrix test, which also scans
 * src/app/api for route files. Roles are looked up from the membership row on
 * the server, never from the request.
 */

import { ForbiddenError } from "./errors";

export const PERMISSIONS = [
  "business.read",
  "member.read",
  "member.invite",
  "member.role.change",
  "member.remove",
  "audit.read",
  "ledger.read",
  "ledger.post",
  "settings.read",
  "settings.update",
  "billing.manage",
  "export.data",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = ["owner", "admin", "manager", "sales", "accountant", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  owner: PERMISSIONS,
  admin: PERMISSIONS.filter((permission) => permission !== "billing.manage"),
  manager: [
    "business.read",
    "member.read",
    "ledger.read",
    "ledger.post",
    "settings.read",
    "export.data",
  ],
  sales: ["business.read", "member.read"],
  accountant: ["business.read", "ledger.read", "audit.read", "export.data"],
  viewer: ["business.read"],
};

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

export function permissionsFor(role: Role): readonly Permission[] {
  return ROLE_PERMISSIONS[role];
}

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export type PermissionContext = {
  userId: string;
  businessId: string;
  role: Role;
};

export function authorize(context: PermissionContext, permission: Permission): void {
  if (!can(context.role, permission)) {
    throw new ForbiddenError(`Role "${context.role}" cannot perform "${permission}"`);
  }
}

/**
 * Route -> required permission. `null` means "any signed-in user" (creating a
 * business, reading your own session). Paths use `:param` for dynamic segments.
 */
export const ENDPOINT_POLICIES = {
  "POST /api/auth/signup": null,
  "POST /api/auth/login": null,
  "POST /api/auth/logout": null,
  "POST /api/auth/verify-email": null,
  "POST /api/auth/verify-email/resend": null,
  "POST /api/auth/password-reset/request": null,
  "POST /api/auth/password-reset/confirm": null,
  "GET /api/auth/session": null,
  "POST /api/auth/2fa/setup": null,
  "POST /api/auth/2fa/confirm": null,
  "GET /api/auth/sessions": null,
  "DELETE /api/auth/sessions": null,
  "DELETE /api/auth/sessions/:sessionId": null,
  "POST /api/email/cron": null,

  "GET /api/businesses": null,
  "POST /api/businesses": null,

  "GET /api/onboarding": null,
  "POST /api/onboarding": null,
  "POST /api/onboarding/:businessId/complete": "settings.update",
  "POST /api/businesses/:businessId/sample-data": "settings.update",
  "GET /api/businesses/:businessId/checklist": "business.read",

  "GET /api/businesses/:businessId/members": "member.read",
  "POST /api/businesses/:businessId/members": "member.invite",
  "PATCH /api/businesses/:businessId/members/:userId": "member.role.change",
  "GET /api/businesses/:businessId/audit": "audit.read",
  "GET /api/businesses/:businessId/trial-balance": "ledger.read",
  "POST /api/businesses/:businessId/journal": "ledger.post",
} as const satisfies Record<string, Permission | null>;

export type EndpointKey = keyof typeof ENDPOINT_POLICIES;

export function policyFor(endpoint: EndpointKey): Permission | null {
  return ENDPOINT_POLICIES[endpoint];
}
