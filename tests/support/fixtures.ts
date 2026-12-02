import { signup, verifyEmail } from "../../src/server/auth/service";
import { createBusiness, requireContext, type MemberRow } from "../../src/server/businesses";
import { withTenant, type Db } from "../../src/server/db";
import type { PermissionContext } from "../../src/server/rbac";

export const PASSWORD = "correct-horse-battery";

export async function verifiedUser(db: Db, email: string): Promise<{ userId: string; email: string }> {
  const { userId, verificationToken } = await signup(db, { email, password: PASSWORD });
  await verifyEmail(db, verificationToken);
  return { userId, email };
}

export async function ownerWithBusiness(
  db: Db,
  name: string,
  currency = "AED",
): Promise<{ userId: string; businessId: string; ctx: PermissionContext }> {
  const user = await verifiedUser(db, `${name.toLowerCase().replace(/[^a-z0-9]/g, "")}@example.test`);
  const business = await createBusiness(db, user.userId, { name, currency, country: "AE" });
  const ctx = await requireContext(db, user.userId, business.id, "business.read");
  return { userId: user.userId, businessId: business.id, ctx };
}

export async function addMemberAsOwner(
  db: Db,
  ctx: PermissionContext,
  email: string,
  role: string,
): Promise<MemberRow> {
  const { addMember } = await import("../../src/server/businesses");
  return addMember(db, ctx, { email, role });
}

export async function accountsFor(db: Db, ctx: PermissionContext) {
  return withTenant(db, ctx, async (tx) => {
    const rows = await tx.query<{ id: string; code: string; name: string }>(
      `select id, code, name from accounts order by code`,
    );
    return rows;
  });
}

export function accountByCode(accounts: { id: string; code: string }[], code: string): string {
  const account = accounts.find((entry) => entry.code === code);
  if (!account) throw new Error(`No account with code ${code}`);
  return account.id;
}
