import { completeOnboarding, type OnboardingInput } from "@/server/onboarding";
import { database } from "@/server/database";
import { assertSameOrigin, errorResponse, json, readJson, requireBusiness } from "@/server/http";

export async function POST(request: Request, context: { params: Promise<{ businessId: string }> }) {
  try {
    assertSameOrigin(request);
    const db = database();
    const { businessId } = await context.params;
    await requireBusiness(db, request, businessId, "settings.update");

    const body = await readJson(request);
    // The session already proved identity and membership; the body may refine
    // the draft but cannot name another tenant.
    const input: Partial<OnboardingInput> = {};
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

    const result = await completeOnboarding(db, (await requireBusiness(db, request, businessId, "business.read")).userId, businessId, input);
    return json(result, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
