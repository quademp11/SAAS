/**
 * Tenancy service. Every function takes a verified context built from the
 * session; none takes a tenant id from a request body.
 */

import { newId, normalizeEmail } from "./auth/tokens";
import { recordAudit } from "./audit";
import { withTenant, type Db, type Tx } from "./db";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { CURRENCY_EXPONENTS } from "@/domain/money";
import { authorize, isRole, permissionsFor, type Permission, type PermissionContext, type Role } from "./rbac";

/** Seeded per business; owners can edit these rows later. */
const STARTER_CHART = [
  { code: "1000", name: "Cash", type: "asset", normal: "debit" },
  { code: "1010", name: "Bank", type: "asset", normal: "debit" },
  { code: "1020", name: "Wallet", type: "asset", normal: "debit" },
  { code: "1100", name: "Accounts receivable", type: "asset", normal: "debit" },
  { code: "1200", name: "Inventory", type: "asset", normal: "debit" },
  { code: "2000", name: "Accounts payable", type: "liability", normal: "credit" },
  { code: "2100", name: "Tax payable", type: "liability", normal: "credit" },
  { code: "2200", name: "Customer credits", type: "liability", normal: "credit" },
  { code: "3000", name: "Opening balance equity", type: "equity", normal: "credit" },
  { code: "4000", name: "Sales revenue", type: "revenue", normal: "credit" },
  { code: "5000", name: "Cost of goods sold", type: "expense", normal: "debit" },
  { code: "6000", name: "Operating expenses", type: "expense", normal: "debit" },
  { code: "6400", name: "Bad debts", type: "expense", normal: "debit" },
] as const;

/**
 * Payment methods the owner can use on day one. The set follows the country; a
 * business may add, rename or deactivate methods, and each one always names the
 * account the money lands in.
 */
const COUNTRY_METHODS: Readonly<Record<string, readonly { name: string; kind: string; code: string }[]>> = {
  AE: [
    { name: "Cash", kind: "cash", code: "1000" },
    { name: "Card", kind: "card", code: "1000" },
    { name: "Bank transfer", kind: "bank", code: "1010" },
    { name: "Cheque", kind: "cheque", code: "1010" },
    { name: "Mobile wallet", kind: "wallet", code: "1020" },
  ],
  SA: [
    { name: "Cash", kind: "cash", code: "1000" },
    { name: "Mada card", kind: "card", code: "1000" },
    { name: "Bank transfer", kind: "bank", code: "1010" },
  ],
  PK: [
    { name: "Cash", kind: "cash", code: "1000" },
    { name: "Bank transfer", kind: "bank", code: "1010" },
    { name: "Easypaisa", kind: "wallet", code: "1020" },
  ],
};

const DEFAULT_METHODS = [
  { name: "Cash", kind: "cash", code: "1000" },
  { name: "Card", kind: "card", code: "1000" },
  { name: "Bank transfer", kind: "bank", code: "1010" },
] as const;

export function paymentMethodsFor(country: string) {
  return COUNTRY_METHODS[country.toUpperCase()] ?? DEFAULT_METHODS;
}

export type BusinessSummary = {
  id: string;
  name: string;
  currency: string;
  country: string;
  role: Role;
};

export async function createBusiness(
  db: Db,
  userId: string,
  input: { name: string; currency: string; country: string },
): Promise<BusinessSummary> {
  const name = input.name.trim();
  if (name.length < 1 || name.length > 120) throw new ValidationError("Business name must be 1–120 characters");

  const currency = input.currency.trim().toUpperCase();
  if (!(currency in CURRENCY_EXPONENTS)) throw new ValidationError(`Unsupported currency: ${currency}`);

  const country = input.country.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) throw new ValidationError("Country must be a two-letter code");

  const businessId = newId();

  await db.transaction(async (tx) => {
    await tx.query("select set_config('app.user_id', $1, true)", [userId]);
    // The business policy checks id = app.business_id, so set it before insert.
    await tx.query("select set_config('app.business_id', $1, true)", [businessId]);

    await tx.query(`insert into businesses (id, name, country, currency, created_by) values ($1, $2, $3, $4, $5)`, [
      businessId,
      name,
      country,
      currency,
      userId,
    ]);
    await tx.query(`insert into memberships (business_id, user_id, role) values ($1, $2, 'owner')`, [
      businessId,
      userId,
    ]);

    for (const account of STARTER_CHART) {
      await tx.query(
        `insert into accounts (business_id, code, name, type, normal_side) values ($1, $2, $3, $4, $5)`,
        [businessId, account.code, account.name, account.type, account.normal],
      );
    }

    // Where a finalized invoice, a payment and a credit note post. The owner can
    // point these at other accounts later; the defaults are the starter chart.
    await tx.query(
      `update businesses set
         receivable_account_id = (select id from accounts where business_id = $1 and code = '1100'),
         revenue_account_id = (select id from accounts where business_id = $1 and code = '4000'),
         tax_account_id = (select id from accounts where business_id = $1 and code = '2100'),
         advance_account_id = (select id from accounts where business_id = $1 and code = '2200'),
         bad_debt_account_id = (select id from accounts where business_id = $1 and code = '6400')
       where id = $1`,
      [businessId],
    );

    // The first expense category, so the expense screen is never a dead end.
    await tx.query(
      `insert into expense_categories (business_id, name, account_id)
       values ($1, 'General expenses', (select id from accounts where business_id = $1 and code = '6000'))`,
      [businessId],
    );

    let sort = 0;
    for (const method of paymentMethodsFor(country)) {
      sort += 1;
      await tx.query(
        `insert into payment_methods (business_id, name, kind, account_id, sort)
         values ($1, $2, $3, (select id from accounts where business_id = $1 and code = $4), $5)`,
        [businessId, method.name, method.kind, method.code, sort],
      );
    }

    await tx.query(`insert into number_sequences (business_id, scope, next_value) values ($1, 'journal', 1)`, [
      businessId,
    ]);

    await recordAudit(tx, {
      businessId,
      actorUserId: userId,
      action: "business.create",
      entity: "business",
      entityId: businessId,
      after: { name, currency, country, role: "owner" },
    });
  });

  return { id: businessId, name, currency, country, role: "owner" };
}

export async function listBusinesses(db: Db, userId: string): Promise<BusinessSummary[]> {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('app.user_id', $1, true)", [userId]);
    const rows = await tx.query<{ id: string; name: string; currency: string; country: string; role: Role }>(
      `select b.id, b.name, b.currency, b.country, m.role
       from memberships m
       join businesses b on b.id = m.business_id
       where m.user_id = $1
       order by b.created_at asc`,
      [userId],
    );
    return rows;
  });
}

/**
 * Resolve the caller's role for this business from the database and check one
 * permission. The tenant id comes from the URL only after this lookup; a
 * non-member gets 404, never a partial view.
 */
export async function requireContext(
  db: Db,
  userId: string,
  businessId: string,
  permission: Permission,
): Promise<PermissionContext> {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('app.business_id', $1, true)", [businessId]);
    await tx.query("select set_config('app.user_id', $1, true)", [userId]);

    const rows = await tx.query<{ role: string }>(
      `select role from memberships where business_id = $1 and user_id = $2`,
      [businessId, userId],
    );
    const role = rows[0]?.role;
    if (!role || !isRole(role)) throw new NotFoundError("Business not found");

    const context: PermissionContext = { userId, businessId, role };
    authorize(context, permission);
    return context;
  });
}

export type MemberRow = { userId: string; email: string; role: Role; createdAt: Date | string };

export async function listMembers(db: Db, context: PermissionContext): Promise<MemberRow[]> {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ user_id: string; email: string; role: Role; created_at: Date | string }>(
      `select m.user_id, u.email, m.role, m.created_at
       from memberships m
       join users u on u.id = m.user_id
       where m.business_id = $1
       order by m.created_at asc`,
      [context.businessId],
    );
    return rows.map((row) => ({ userId: row.user_id, email: row.email, role: row.role, createdAt: row.created_at }));
  });
}

export async function addMember(
  db: Db,
  context: PermissionContext,
  input: { email: string; role: string },
): Promise<MemberRow> {
  const email = normalizeEmail(input.email);
  const role = input.role;
  if (!isRole(role) || role === "owner") {
    throw new ValidationError("Choose a role other than owner");
  }

  return withTenant(db, context, async (tx) => {
    // A user may only be found by the exact address supplied.
    await tx.query("select set_config('app.login_email', $1, true)", [email]);
    const users = await tx.query<{ id: string; email: string }>(`select id, email from users where lower(email) = lower($1)`, [
      email,
    ]);
    const user = users[0];
    if (!user) throw new NotFoundError("No account uses that email yet");

    try {
      await tx.query(`insert into memberships (business_id, user_id, role) values ($1, $2, $3)`, [
        context.businessId,
        user.id,
        role,
      ]);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictError("That person is already a member");
      throw error;
    }

    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "member.add",
      entity: "membership",
      entityId: user.id,
      after: { email: user.email, role },
    });

    return { userId: user.id, email: user.email, role, createdAt: new Date() };
  });
}

export async function changeMemberRole(
  db: Db,
  context: PermissionContext,
  targetUserId: string,
  role: string,
): Promise<{ before: Role; after: Role }> {
  if (!isRole(role)) throw new ValidationError("Unknown role");
  if (targetUserId === context.userId) throw new ConflictError("You cannot change your own role");

  return withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ role: Role }>(
      `select role from memberships where business_id = $1 and user_id = $2 for update`,
      [context.businessId, targetUserId],
    );
    const current = rows[0];
    if (!current) throw new NotFoundError("Member not found");

    if (current.role === "owner" && role !== "owner") {
      const owners = await tx.query<{ count: string }>(
        `select count(*)::text as count from memberships where business_id = $1 and role = 'owner'`,
        [context.businessId],
      );
      if (owners[0]?.count === "1") throw new ConflictError("A business needs at least one owner");
    }

    await tx.query(`update memberships set role = $3 where business_id = $1 and user_id = $2`, [
      context.businessId,
      targetUserId,
      role,
    ]);
    await recordAudit(tx, {
      businessId: context.businessId,
      actorUserId: context.userId,
      action: "member.role.change",
      entity: "membership",
      entityId: targetUserId,
      before: { role: current.role },
      after: { role },
    });

    return { before: current.role, after: role };
  });
}

export async function listAudit(db: Db, context: PermissionContext, limit = 50) {
  return withTenant(db, context, async (tx) => {
    const rows = await tx.query(
      `select id, actor_user_id, action, entity, entity_id, before, after, created_at
       from audit_log
       where business_id = $1
       order by created_at desc, id desc
       limit $2`,
      [context.businessId, Math.min(Math.max(limit, 1), 200)],
    );
    return rows.map((row) => ({
      id: row.id,
      actorUserId: row.actor_user_id,
      action: row.action,
      entity: row.entity,
      entityId: row.entity_id,
      before: row.before,
      after: row.after,
      createdAt: row.created_at,
    }));
  });
}

export function permissionsForContext(context: PermissionContext): readonly Permission[] {
  return permissionsFor(context.role);
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505";
}
