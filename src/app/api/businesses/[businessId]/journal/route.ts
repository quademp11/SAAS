import { postEntry, type PostLine } from "@/server/ledger";
import { database } from "@/server/database";
import { ValidationError } from "@/server/errors";
import {
  assertSameOrigin,
  errorResponse,
  json,
  optionalString,
  readJson,
  requireBusiness,
  stringField,
} from "@/server/http";

type Params = { params: Promise<{ businessId: string }> };

function minor(value: unknown, field: string): bigint {
  if (typeof value !== "string" || !/^\d{1,18}$/.test(value)) {
    throw new ValidationError(`${field} must be a non-negative integer string of minor units`);
  }
  return BigInt(value);
}

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const { businessId } = await params;
    const db = database();
    const context = await requireBusiness(db, request, businessId, "ledger.post");
    const body = await readJson(request);

    if (!Array.isArray(body.lines) || body.lines.length < 2) {
      throw new ValidationError("A journal entry needs at least two lines");
    }

    const lines: PostLine[] = body.lines.map((raw, index) => {
      if (typeof raw !== "object" || raw === null) throw new ValidationError(`lines[${index}] must be an object`);
      const line = raw as Record<string, unknown>;
      return {
        accountId: stringField(line, "accountId"),
        debitMinor: minor(line.debitMinor ?? "0", `lines[${index}].debitMinor`),
        creditMinor: minor(line.creditMinor ?? "0", `lines[${index}].creditMinor`),
      };
    });

    const entry = await postEntry(db, context, {
      entryDate: stringField(body, "entryDate"),
      memo: optionalString(body, "memo"),
      idempotencyKey: optionalString(body, "idempotencyKey"),
      sourceType: optionalString(body, "sourceType"),
      sourceId: optionalString(body, "sourceId"),
      lines,
    });

    return json({ entry }, entry.replayed ? 200 : 201);
  } catch (error) {
    return errorResponse(error);
  }
}
