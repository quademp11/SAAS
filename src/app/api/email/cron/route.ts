import { database } from "@/server/database";
import { CRON_SECRET_HEADER, processEmailQueue } from "@/server/email/cron";
import { errorResponse, json } from "@/server/http";

/**
 * Called by a scheduler, not by the browser. Requires the secret header and
 * answers 403 without it. Kept out of the request path on purpose: delivery
 * must not depend on a fire-and-forget call after a response is sent.
 */
export async function POST(request: Request) {
  try {
    const result = await processEmailQueue(database(), request.headers.get(CRON_SECRET_HEADER));
    return json(result);
  } catch (error) {
    return errorResponse(error);
  }
}
