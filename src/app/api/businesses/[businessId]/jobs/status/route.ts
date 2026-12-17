import { database } from "@/server/database";
import { errorResponse, json, requireBusiness } from "@/server/http";
import { withTenant, type Db } from "@/server/db";
import type { PermissionContext } from "@/server/rbac";

type Params = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const db = database();
    const { businessId } = await params;
    const context = await requireBusiness(db, request, businessId, "jobs.read");
    const status = await jobStatus(db, context, businessId);
    return json({ jobStatus: status });
  } catch (error) {
    return errorResponse(error);
  }
}

async function jobStatus(db: Db, context: PermissionContext, businessId: string) {
  const { recurring, emailLast } = await withTenant(db, context, async (tx) => {
    const rows = await tx.query<{ last_run_on: string | null; failed: number; due: number }>(
      `select max(last_run_on)::text as last_run_on,
              coalesce(sum(case when failure_count > 0 or last_error <> '' then 1 else 0 end), 0)::int as failed,
              coalesce(sum(case when next_run_on <= current_date then 1 else 0 end), 0)::int as due
         from expense_templates
        where business_id = $1 and active`,
      [businessId],
    );
    const row = rows[0];
    const emailRows = await tx.query<{ last_sent_at: string | null }>(
      `select max(sent_at)::text as last_sent_at from email_queue where status = 'sent'`,
    );
    return {
      recurring: {
        lastRunAt: row?.last_run_on ?? null,
        failed: Number(row?.failed ?? 0),
        due: Number(row?.due ?? 0),
      },
      emailLast: emailRows[0]?.last_sent_at ?? null,
    };
  });

  return {
    recurringExpenses: {
      lastRunAt: recurring.lastRunAt,
      failed: recurring.failed,
      due: recurring.due,
      message:
        recurring.failed > 0
          ? `${recurring.failed} recurring template${recurring.failed === 1 ? "" : "s"} failed; ${recurring.due} due to run.`
          : recurring.due > 0
            ? `${recurring.due} recurring template${recurring.due === 1 ? "" : "s"} due to run.`
            : "Recurring expenses are up to date.",
    },
    emailQueue: {
      lastSuccessAt: emailLast,
    },
  };
}