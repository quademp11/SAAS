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
  "customers.write",
  "products.write",
  "catalog.write",
  "import.run",
  "invoices.write",
  "payments.write",
  "credit_notes.write",
  "invoices.share",
  "write_off.create",
  "credit_limits.override",
  "expenses.write",
  "expenses.approve",
  "accounts.manage",
  "jobs.read",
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
    "customers.write",
    "products.write",
    "catalog.write",
    "import.run",
    "invoices.write",
    "payments.write",
    "credit_notes.write",
    "invoices.share",
    "write_off.create",
    "credit_limits.override",
    "expenses.write",
    "expenses.approve",
    "accounts.manage",
  ],
  sales: [
    "business.read",
    "member.read",
    "customers.write",
    "export.data",
    "invoices.write",
    "payments.write",
    "invoices.share",
  ],
  accountant: [
    "business.read",
    "ledger.read",
    "audit.read",
    "export.data",
    "credit_notes.write",
    "invoices.share",
    "write_off.create",
  ],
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

  "GET /api/businesses/:businessId/customers": "business.read",
  "POST /api/businesses/:businessId/customers": "customers.write",
  "GET /api/businesses/:businessId/customers/duplicates": "business.read",
  "PATCH /api/businesses/:businessId/customers/bulk": "customers.write",
  "GET /api/businesses/:businessId/customers/:customerId": "business.read",
  "GET /api/businesses/:businessId/customers/:customerId/ledger": "business.read",
  "POST /api/businesses/:businessId/customers/:customerId/opening-balance": "ledger.post",
  "POST /api/businesses/:businessId/customers/:customerId/write-off": "write_off.create",
  "POST /api/businesses/:businessId/customers/:customerId/write-offs/:writeOffId/reverse": "write_off.create",
  "GET /api/businesses/:businessId/customers/:customerId/statement": "export.data",
  "POST /api/businesses/:businessId/customers/:customerId/reminder": "invoices.share",
  "PATCH /api/businesses/:businessId/customers/:customerId": "customers.write",
  "DELETE /api/businesses/:businessId/customers/:customerId": "customers.write",

  "GET /api/businesses/:businessId/products": "business.read",
  "POST /api/businesses/:businessId/products": "products.write",
  "PATCH /api/businesses/:businessId/products/bulk": "products.write",
  "GET /api/businesses/:businessId/products/:productId": "business.read",
  "PATCH /api/businesses/:businessId/products/:productId": "products.write",
  "DELETE /api/businesses/:businessId/products/:productId": "products.write",

  "GET /api/businesses/:businessId/suppliers": "business.read",
  "POST /api/businesses/:businessId/suppliers": "products.write",
  "PATCH /api/businesses/:businessId/suppliers/:supplierId": "products.write",
  "DELETE /api/businesses/:businessId/suppliers/:supplierId": "products.write",

  "GET /api/businesses/:businessId/catalog": "business.read",
  "POST /api/businesses/:businessId/catalog": "catalog.write",

  "GET /api/businesses/:businessId/fields": "business.read",
  "POST /api/businesses/:businessId/fields": "settings.update",

  "POST /api/businesses/:businessId/imports": "import.run",
  "POST /api/businesses/:businessId/imports/:importId/undo": "import.run",

  "GET /api/businesses/:businessId/export": "export.data",
  "GET /api/businesses/:businessId/search": "business.read",

  "GET /api/businesses/:businessId/views": "business.read",
  "POST /api/businesses/:businessId/views": "business.read",
  "DELETE /api/businesses/:businessId/views/:viewId": "business.read",

  "GET /api/businesses/:businessId/dashboard": "business.read",
  "GET /api/businesses/:businessId/jobs/status": "jobs.read",
  "GET /api/businesses/:businessId/reports": "business.read",
  "GET /api/businesses/:businessId/reports/:reportId": "business.read",
  "GET /api/businesses/:businessId/reports/:reportId/export": "export.data",
  "GET /api/businesses/:businessId/reports/:reportId/drilldown": "business.read",

  "GET /api/businesses/:businessId/members": "member.read",
  "POST /api/businesses/:businessId/members": "member.invite",
  "PATCH /api/businesses/:businessId/members/:userId": "member.role.change",
  "GET /api/businesses/:businessId/audit": "audit.read",
  "GET /api/businesses/:businessId/trial-balance": "ledger.read",
  "POST /api/businesses/:businessId/journal": "ledger.post",

  "GET /api/businesses/:businessId/invoices": "business.read",
  "POST /api/businesses/:businessId/invoices": "invoices.write",
  "GET /api/businesses/:businessId/invoices/:invoiceId": "business.read",
  "PATCH /api/businesses/:businessId/invoices/:invoiceId": "invoices.write",
  "POST /api/businesses/:businessId/invoices/:invoiceId/finalize": "invoices.write",
  "POST /api/businesses/:businessId/invoices/:invoiceId/share": "invoices.share",
  "DELETE /api/businesses/:businessId/invoices/:invoiceId/share": "invoices.share",
  "GET /api/businesses/:businessId/invoices/:invoiceId/pdf": "business.read",
  "POST /api/businesses/:businessId/invoices/:invoiceId/email": "invoices.share",

  "GET /api/businesses/:businessId/payment-methods": "business.read",
  "GET /api/businesses/:businessId/payments": "business.read",
  "POST /api/businesses/:businessId/payments": "payments.write",
  "POST /api/businesses/:businessId/payments/:paymentId/reverse": "payments.write",

  "GET /api/businesses/:businessId/credit-notes": "business.read",
  "POST /api/businesses/:businessId/credit-notes": "credit_notes.write",
  "GET /api/businesses/:businessId/credit-notes/:creditNoteId": "business.read",
  "GET /api/businesses/:businessId/credit-notes/:creditNoteId/pdf": "business.read",

  "GET /api/businesses/:businessId/reconciliation": "ledger.read",

  "GET /api/businesses/:businessId/expenses": "business.read",
  "POST /api/businesses/:businessId/expenses": "expenses.write",
  "GET /api/businesses/:businessId/expenses/export": "export.data",
  "GET /api/businesses/:businessId/expenses/settings": "settings.read",
  "PATCH /api/businesses/:businessId/expenses/settings": "settings.update",
  "POST /api/businesses/:businessId/expenses/recurring/run": null,
  "GET /api/businesses/:businessId/expenses/:expenseId": "business.read",
  "POST /api/businesses/:businessId/expenses/:expenseId/approve": "expenses.approve",
  "POST /api/businesses/:businessId/expenses/:expenseId/reject": "expenses.approve",
  "POST /api/businesses/:businessId/expenses/:expenseId/reverse": "expenses.write",
  "GET /api/businesses/:businessId/expenses/:expenseId/attachments": "business.read",
  "POST /api/businesses/:businessId/expenses/:expenseId/attachments": "expenses.write",
  "GET /api/businesses/:businessId/expenses/:expenseId/attachments/:attachmentId": "business.read",

  "GET /api/businesses/:businessId/expense-categories": "business.read",
  "POST /api/businesses/:businessId/expense-categories": "expenses.write",
  "GET /api/businesses/:businessId/expense-templates": "business.read",
  "POST /api/businesses/:businessId/expense-templates": "expenses.write",
  "PATCH /api/businesses/:businessId/expense-templates/:templateId": "expenses.write",

  "GET /api/businesses/:businessId/accounts": "business.read",
  "GET /api/businesses/:businessId/accounts/:accountId/statement": "business.read",
  "GET /api/businesses/:businessId/accounts/:accountId/export": "export.data",
  "POST /api/businesses/:businessId/accounts/:accountId/opening-balance": "accounts.manage",
  "GET /api/businesses/:businessId/account-transfers": "business.read",
  "POST /api/businesses/:businessId/account-transfers": "accounts.manage",

  "GET /api/businesses/:businessId/invoice-settings": "settings.read",
  "PATCH /api/businesses/:businessId/invoice-settings": "settings.update",

  "GET /api/public/invoices/:token/pdf": null,
} as const satisfies Record<string, Permission | null>;

export type EndpointKey = keyof typeof ENDPOINT_POLICIES;

export function policyFor(endpoint: EndpointKey): Permission | null {
  return ENDPOINT_POLICIES[endpoint];
}
