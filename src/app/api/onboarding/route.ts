import { getOnboardingState, saveOnboardingDraft, type OnboardingInput } from "@/server/onboarding";
import { database } from "@/server/database";
import { ForbiddenError } from "@/server/errors";
import {
  assertSameOrigin,
  errorResponse,
  json,
  optionalString,
  readJson,
  requireSession,
} from "@/server/http";

export async function GET(request: Request) {
  try {
    const db = database();
    const user = await requireSession(db, request);
    return json({ onboarding: await getOnboardingState(db, user.id) });
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * Save-and-resume. The first call creates the draft business; later calls
 * update it. Nothing from the template is applied here.
 */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const db = database();
    const user = await requireSession(db, request);
    if (!user.emailVerified) throw new ForbiddenError("Verify your email before setting up a business");

    const body = await readJson(request);
    const input: Partial<OnboardingInput> & { businessId?: string } = {
      businessId: optionalString(body, "businessId"),
    };
    if (typeof body.name === "string") input.name = body.name;
    if (typeof body.country === "string") input.country = body.country;
    if (typeof body.currency === "string") input.currency = body.currency;
    if (typeof body.timezone === "string") input.timezone = body.timezone;
    if (typeof body.taxInclusive === "boolean") input.taxInclusive = body.taxInclusive;
    if (Array.isArray(body.taxRates)) {
      input.taxRates = body.taxRates
        .filter((rate): rate is Record<string, unknown> => typeof rate === "object" && rate !== null)
        .map((rate) => ({
          name: String(rate.name ?? ""),
          rateBp: Number(rate.rateBp ?? 0),
          isDefault: Boolean(rate.isDefault),
        }));
    }
    if (body.fiscalYearStartMonth !== undefined) input.fiscalYearStartMonth = Number(body.fiscalYearStartMonth);
    if (typeof body.invoiceNumberFormat === "string") input.invoiceNumberFormat = body.invoiceNumberFormat;
    if (typeof body.dateFormat === "string") input.dateFormat = body.dateFormat;
    if (typeof body.numberFormat === "string") input.numberFormat = body.numberFormat;
    if (typeof body.industry === "string") input.industry = body.industry;
    if (body.industryAnswers && typeof body.industryAnswers === "object" && !Array.isArray(body.industryAnswers)) {
      input.industryAnswers = body.industryAnswers as Record<string, string>;
    }
    if (typeof body.sampleData === "boolean") input.sampleData = body.sampleData;
    if (body.step !== undefined) input.step = Number(body.step);

    const saved = await saveOnboardingDraft(db, user.id, input);
    return json({ businessId: saved.businessId, step: saved.step }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
