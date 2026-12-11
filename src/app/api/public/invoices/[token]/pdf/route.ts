import { database } from "@/server/database";
import { publicInvoicePdf } from "@/server/documents";
import { errorResponse, json } from "@/server/http";
import { paperFrom, pdfResponse } from "@/server/pdf-response";
import { publicRateLimit, publicTokenKey } from "@/server/public-rate-limit";

type Params = { params: Promise<{ token: string }> };

/**
 * The customer's copy. No session: the unguessable token is the whole
 * credential, and the database policy allows exactly this one invoice.
 *
 * The file name never contains the token, so a download does not leak the
 * credential into a folder listing or a browser download log.
 */
export async function GET(request: Request, { params }: Params) {
  try {
    const { token } = await params;
    const limited = publicRateLimit(publicTokenKey(token));
    if (!limited.ok) {
      const response = json({ error: { code: "rate_limited", message: "Too many requests" } }, 429);
      response.headers.set("retry-after", String(limited.retryAfterSeconds));
      return response;
    }
    const paper = paperFrom(request);
    const bytes = await publicInvoicePdf(database(), token, paper);
    return pdfResponse(bytes, paper === "receipt" ? "receipt.pdf" : "invoice.pdf");
  } catch (error) {
    return errorResponse(error);
  }
}
