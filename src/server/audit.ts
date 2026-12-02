import type { Tx } from "./db";

export type AuditInput = {
  businessId: string;
  actorUserId: string;
  action: string;
  entity: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
};

/**
 * Audit rows are written inside the same transaction as the change they
 * describe, so a committed mutation always has its trail. The table is
 * append-only (trigger + revoked UPDATE/DELETE for the app role).
 */
export async function recordAudit(tx: Tx, input: AuditInput): Promise<void> {
  await tx.query(
    `insert into audit_log (business_id, actor_user_id, action, entity, entity_id, before, after, ip)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      input.businessId,
      input.actorUserId,
      input.action,
      input.entity,
      input.entityId ?? null,
      input.before === undefined ? null : JSON.stringify(input.before),
      input.after === undefined ? null : JSON.stringify(input.after),
      input.ip ?? null,
    ],
  );
}
