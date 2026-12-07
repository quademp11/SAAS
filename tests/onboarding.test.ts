/**
 * Phase 1b-i: onboarding, templates as data, sample data, the trial clock and
 * tenant isolation. Everything runs as `app_user` with RLS forced.
 */

import { describe, expect, test , setDefaultTimeout } from "bun:test";
import {
  completeOnboarding,
  formatInvoiceNumber,
  getOnboardingState,
  readChecklist,
  readOverview,
  saveOnboardingDraft,
  setSampleData,
  trialDaysLeft,
} from "../src/server/onboarding";
import { requireContext } from "../src/server/businesses";
import { ForbiddenError, NotFoundError } from "../src/server/errors";
import { t } from "../src/lib/i18n";
import { COUNTRIES, findCountry, taxLabelKeyForCountry } from "../src/domain/countries";
import { findIndustry } from "../src/domain/industry-templates";
import { freshDatabase } from "./support/db";
import { verifiedUser } from "./support/fixtures";

// Bun applies the default timeout per test file, and a migrated PGlite database
// takes 5–9 seconds on a slow machine (the slowest measured test was 7.5s), past
// Bun’s 5s default. 30s keeps plain `bun test` reliable without hiding a hang.
setDefaultTimeout(30_000);

const RETAIL = {
  name: "Marwa Trading",
  country: "AE",
  currency: "AED",
  timezone: "Asia/Dubai",
  taxInclusive: false,
  taxRates: [
    { name: "VAT 5%", rateBp: 500, isDefault: true },
    { name: "Zero-rated", rateBp: 0 },
  ],
  fiscalYearStartMonth: 1,
  invoiceNumberFormat: "INV-{YYYY}-{SEQ:5}",
  dateFormat: "DD MMM YYYY",
  numberFormat: "1,234.56",
  industry: "retail",
  industryAnswers: { track_stock: "yes" },
  sampleData: true,
  step: 5,
};

async function draftFor(
  db: Awaited<ReturnType<typeof freshDatabase>>["db"],
  userId: string,
  overrides: Partial<typeof RETAIL> = {},
) {
  const saved = await saveOnboardingDraft(db, userId, { ...RETAIL, ...overrides });
  return saved.businessId;
}

describe("country defaults are data", () => {
  test("every country has a currency, tax defaults and translated labels", () => {
    for (const country of COUNTRIES) {
      expect(country.currency).toMatch(/^[A-Z]{3}$/);
      expect(country.taxRates.length).toBeGreaterThan(0);
      expect(country.taxRates.some((rate) => rate.isDefault)).toBe(true);
      expect(country.timezones.length).toBeGreaterThan(0);
      expect(findCountry(country.code).code).toBe(country.code);
    }
  });

  test("the tax name follows the country, not a component", () => {
    expect(t(taxLabelKeyForCountry("AE") as never)).toBe("VAT");
    expect(t(taxLabelKeyForCountry("IN") as never)).toBe("GST");
    expect(t(taxLabelKeyForCountry("US") as never)).toBe("Sales tax");
    expect(findCountry("PK").fiscalYearStartMonth).toBe(7);
    expect(findCountry("unknown").code).toBe("AE");
  });

  test("templates are data with terminology keys and starter rows", () => {
    for (const id of ["retail", "pharmacy", "salon", "other"] as const) {
      const template = findIndustry(id);
      expect(template.id).toBe(id);
      expect(template.sample.products.length).toBeGreaterThan(0);
      expect(template.sample.customers.length).toBeGreaterThan(0);
      expect(findIndustry(template.id).id).toBe(template.id);
    }
    expect(findIndustry("pharmacy").modules).toContain("batches");
    expect(findIndustry("salon").modules).toContain("appointments");
  });
});

describe("onboarding", () => {
  test("a draft saves and resumes without creating template rows", async () => {
    const { db } = await freshDatabase();
    const user = await verifiedUser(db, "draft@example.test");

    const saved = await saveOnboardingDraft(db, user.userId, { ...RETAIL, name: "Draft Co", sampleData: false });
    expect(saved.businessId).toBeTruthy();

    const state = await getOnboardingState(db, user.userId);
    expect(state?.business.name).toBe("Draft Co");
    expect(state?.business.onboardingCompletedAt).toBeNull();
    expect(state?.taxRates.map((rate) => rate.name)).toEqual(["VAT 5%", "Zero-rated"]);

    const ctx = await requireContext(db, user.userId, saved.businessId, "business.read");
    const overview = await readOverview(db, ctx);
    expect(overview.counts).toEqual({ products: 0, customers: 0, invoices: 0, members: 1 });

    const categories = await db.transaction(async (tx) => {
      await tx.query("select set_config('app.business_id', $1, true)", [saved.businessId]);
      return tx.query("select id from business_categories");
    });
    expect(categories.length).toBe(0);
  });

  test("completing applies the template, starts the trial and loads marked sample data", async () => {
    const { db } = await freshDatabase();
    const user = await verifiedUser(db, "complete@example.test");
    const businessId = await draftFor(db, user.userId);

    const result = await completeOnboarding(db, user.userId, businessId, RETAIL);
    expect(result.sampleLoaded).toBe(true);
    const ends = new Date(result.trialEndsAt).getTime();
    const expected = Date.now() + 10 * 24 * 60 * 60 * 1000;
    expect(Math.abs(ends - expected)).toBeLessThan(60_000);

    const ctx = await requireContext(db, user.userId, businessId, "business.read");
    const overview = await readOverview(db, ctx);
    expect(overview.counts.products).toBe(6);
    expect(overview.counts.customers).toBe(3);
    expect(overview.counts.invoices).toBe(2);
    expect(overview.sample).toEqual({ customers: 3, products: 6, invoices: 2 });

    const state = await getOnboardingState(db, user.userId);
    expect(state?.business.onboardingCompletedAt).toBeTruthy();
    expect(state?.taxRates).toHaveLength(2);
    expect(state?.business.industry).toBe("retail");

    const modules = await db.transaction(async (tx) => {
      await tx.query("select set_config('app.business_id', $1, true)", [businessId]);
      return tx.query<{ module: string; enabled: boolean }>("select module, enabled from business_modules order by module");
    });
    expect(modules.map((row) => row.module)).toEqual([
      "customers",
      "dashboard",
      "products",
      "reports",
      "sales",
      "stock",
    ]);
    expect(modules.every((row) => row.enabled)).toBe(true);

    const invoice = await db.transaction(async (tx) => {
      await tx.query("select set_config('app.business_id', $1, true)", [businessId]);
      return tx.query<{ subtotal_minor: string; tax_minor: string; total_minor: string; is_sample: boolean }>(
        "select subtotal_minor, tax_minor, total_minor, is_sample from invoices order by number limit 1",
      );
    });
    expect(invoice[0]?.is_sample).toBe(true);
    expect(Number(invoice[0]!.subtotal_minor) + Number(invoice[0]!.tax_minor)).toBe(
      Number(invoice[0]!.total_minor),
    );

    const audit = await db.transaction(async (tx) => {
      await tx.query("select set_config('app.business_id', $1, true)", [businessId]);
      return tx.query<{ action: string }>("select action from audit_log order by created_at");
    });
    expect(audit.map((row) => row.action)).toContain("onboarding.complete");
  });

  test("the pharmacy template seeds its own fields and modules", async () => {
    const { db } = await freshDatabase();
    const user = await verifiedUser(db, "pharmacy@example.test");
    const businessId = await draftFor(db, user.userId, { industry: "pharmacy", name: "Noor Pharmacy" });
    await completeOnboarding(db, user.userId, businessId, {
      ...RETAIL,
      industry: "pharmacy",
      industryAnswers: { prescriptions: "yes", batches: "yes" },
      sampleData: false,
    });

    const state = await getOnboardingState(db, user.userId);
    expect(state?.business.industry).toBe("pharmacy");
    const ctx = await requireContext(db, user.userId, businessId, "business.read");
    expect((await readOverview(db, ctx)).counts.products).toBe(0);

    const data = await db.transaction(async (tx) => {
      await tx.query("select set_config('app.business_id', $1, true)", [businessId]);
      return {
        fields: await tx.query<{ label: string }>("select label from business_custom_fields order by label"),
        modules: await tx.query<{ module: string }>("select module from business_modules"),
      };
    });
    expect(data.fields.map((row) => row.label)).toContain(t("field.batchNumber"));
    expect(data.fields.map((row) => row.label)).toContain(t("field.expiryDate"));
    expect(data.modules.map((row) => row.module)).toContain("batches");
  });

  test("sample rows take the shape of the industry", async () => {
    const { db } = await freshDatabase();

    async function seeded(email: string, industry: "retail" | "pharmacy" | "salon") {
      const user = await verifiedUser(db, email);
      const businessId = await draftFor(db, user.userId, { industry });
      await completeOnboarding(db, user.userId, businessId, { ...RETAIL, industry });
      const rows = await db.transaction(async (tx) => {
        await tx.query("select set_config('app.business_id', $1, true)", [businessId]);
        return {
          products: await tx.query<{ name: string; custom_fields: Record<string, string> }>(
            "select name, custom_fields from products where is_sample order by name",
          ),
          staff: await tx.query<{ name: string; role: string; is_sample: boolean }>(
            "select name, role, is_sample from business_staff order by name",
          ),
        };
      });
      return { ...rows, businessId, userId: user.userId };
    }

    const pharmacy = await seeded("pharmacy-sample@example.test", "pharmacy");
    expect(pharmacy.products.every((row) => row.custom_fields.batchNumber)).toBe(true);
    expect(pharmacy.products.every((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.custom_fields.expiryDate ?? ""))).toBe(true);
    expect(pharmacy.products.map((row) => row.name)).toContain("Paracetamol 500 mg (20)");
    expect(pharmacy.staff).toHaveLength(0);

    const salon = await seeded("salon-sample@example.test", "salon");
    expect(salon.products.map((row) => row.name)).toContain("Haircut & finish");
    expect(salon.staff.map((row) => row.name)).toEqual(["Aisha Rahman", "Bilal Khan", "Nadia Yusuf"]);
    expect(salon.staff.every((row) => row.is_sample)).toBe(true);
    expect(salon.staff.map((row) => row.role)).toContain("Barber");

    const retail = await seeded("retail-sample@example.test", "retail");
    expect(retail.products.map((row) => row.name)).toContain("Basmati Rice 5 kg");
    expect(retail.products.every((row) => row.custom_fields.brand)).toBe(true);
    expect(retail.staff).toHaveLength(0);

    // Removing sample data removes the industry-shaped rows too, staff included.
    const salonCtx = await requireContext(db, salon.userId, salon.businessId, "settings.update");
    await setSampleData(db, salonCtx, false);
    const afterRemoval = await db.transaction(async (tx) => {
      await tx.query("select set_config('app.business_id', $1, true)", [salon.businessId]);
      return tx.query("select id from business_staff");
    });
    expect(afterRemoval).toHaveLength(0);
  });

  test("sample data is removed without touching real rows, then loaded again", async () => {
    const { db } = await freshDatabase();
    const user = await verifiedUser(db, "samples@example.test");
    const businessId = await draftFor(db, user.userId);
    await completeOnboarding(db, user.userId, businessId, RETAIL);
    const ctx = await requireContext(db, user.userId, businessId, "settings.update");

    await db.transaction(async (tx) => {
      await tx.query("select set_config('app.business_id', $1, true)", [businessId]);
      await tx.query(`insert into customers (business_id, name, is_sample) values ($1, 'Real Customer', false)`, [
        businessId,
      ]);
    });

    await setSampleData(db, ctx, false);
    let overview = await readOverview(db, ctx);
    expect(overview.sample).toEqual({ customers: 0, products: 0, invoices: 0 });
    expect(overview.counts).toEqual({ products: 0, customers: 1, invoices: 0, members: 1 });

    await setSampleData(db, ctx, true);
    overview = await readOverview(db, ctx);
    expect(overview.sample).toEqual({ customers: 3, products: 6, invoices: 2 });
    expect(overview.counts.customers).toBe(4);
  });

  test("the checklist follows real rows", async () => {
    const { db } = await freshDatabase();
    const user = await verifiedUser(db, "checklist@example.test");
    const businessId = await draftFor(db, user.userId);
    await completeOnboarding(db, user.userId, businessId, { ...RETAIL, sampleData: false });
    const ctx = await requireContext(db, user.userId, businessId, "business.read");

    let checklist = await readChecklist(db, ctx);
    expect(checklist.map((item) => item.done)).toEqual([false, false, false, false]);

    await db.transaction(async (tx) => {
      await tx.query("select set_config('app.business_id', $1, true)", [businessId]);
      await tx.query(`insert into products (business_id, name, price_minor) values ($1, 'Real product', 100)`, [
        businessId,
      ]);
      const customer = await tx.query<{ id: string }>(
        `insert into customers (business_id, name) values ($1, 'Real customer') returning id`,
        [businessId],
      );
      await tx.query(
        `insert into invoices (business_id, number, customer_id, status, subtotal_minor, tax_minor, total_minor, currency)
         values ($1, 'INV-2026-00001', $2, 'draft', 100, 5, 105, 'AED')`,
        [businessId, customer[0]!.id],
      );
    });

    checklist = await readChecklist(db, ctx);
    expect(checklist.find((item) => item.id === "product")?.done).toBe(true);
    expect(checklist.find((item) => item.id === "customer")?.done).toBe(true);
    expect(checklist.find((item) => item.id === "invoice")?.done).toBe(true);
    expect(checklist.find((item) => item.id === "member")?.done).toBe(false);
  });

  test("a business cannot be completed twice", async () => {
    const { db } = await freshDatabase();
    const user = await verifiedUser(db, "twice@example.test");
    const businessId = await draftFor(db, user.userId);
    await completeOnboarding(db, user.userId, businessId, RETAIL);
    await expect(completeOnboarding(db, user.userId, businessId, RETAIL)).rejects.toThrow(/already finished/i);
  });
});

describe("tenant isolation and permissions", () => {
  test("another business cannot read a draft, its template rows or its sample data", async () => {
    const { db } = await freshDatabase();
    const owner = await verifiedUser(db, "owner-a@example.test");
    const stranger = await verifiedUser(db, "stranger@example.test");

    const draft = await saveOnboardingDraft(db, owner.userId, { ...RETAIL, name: "Alpha Retail", sampleData: false });
    await completeOnboarding(db, owner.userId, draft.businessId, RETAIL);

    expect(await getOnboardingState(db, stranger.userId)).toBeNull();
    await expect(
      requireContext(db, stranger.userId, draft.businessId, "business.read"),
    ).rejects.toBeInstanceOf(NotFoundError);

    // Repeat the tenant filter and the identity push the RLS policies read.
    // A different business id still returns nothing.
    const otherBusiness = await db.transaction(async (tx) => {
      await tx.query("select set_config('app.business_id', $1, true)", ["00000000-0000-0000-0000-000000000001"]);
      await tx.query("select set_config('app.user_id', $1, true)", [stranger.userId]);
      return tx.query("select id from customers");
    });
    expect(otherBusiness).toHaveLength(0);

    // Sanity: the real owner sees their own rows.
    const ownerRows = await db.transaction(async (tx) => {
      await tx.query("select set_config('app.business_id', $1, true)", [draft.businessId]);
      await tx.query("select set_config('app.user_id', $1, true)", [owner.userId]);
      return tx.query("select id from customers");
    });
    expect(ownerRows.length).toBeGreaterThan(0);

    const other = await verifiedUser(db, "owner-b@example.test");
    const second = await saveOnboardingDraft(db, other.userId, { ...RETAIL, name: "Beta Retail" });
    await completeOnboarding(db, other.userId, second.businessId, RETAIL);
    await setSampleData(db, await requireContext(db, other.userId, second.businessId, "settings.update"), false);

    const firstOverview = await readOverview(
      db,
      await requireContext(db, owner.userId, draft.businessId, "business.read"),
    );
    expect(firstOverview.sample.customers).toBe(3);
  });

  test("a viewer cannot complete onboarding or change sample data", async () => {
    const { db } = await freshDatabase();
    const owner = await verifiedUser(db, "viewer-owner@example.test");
    const draft = await saveOnboardingDraft(db, owner.userId, { ...RETAIL, name: "Gamma Retail" });
    const viewer = await verifiedUser(db, "viewer-role@example.test");
    await db.transaction(async (tx) => {
      await tx.query("select set_config('app.business_id', $1, true)", [draft.businessId]);
      await tx.query(`insert into memberships (business_id, user_id, role) values ($1, $2, 'viewer')`, [
        draft.businessId,
        viewer.userId,
      ]);
    });

    await expect(
      requireContext(db, viewer.userId, draft.businessId, "settings.update"),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const ctx = await requireContext(db, viewer.userId, draft.businessId, "business.read");
    expect(await readChecklist(db, ctx)).toHaveLength(4);
  });
});

describe("trial clock and numbering", () => {
  test("days left is ceiling of whole days and never negative", () => {
    const now = new Date("2026-12-01T12:00:00Z");
    expect(trialDaysLeft("2026-12-11T12:00:00Z", now)).toBe(10);
    expect(trialDaysLeft("2026-12-02T12:00:00Z", now)).toBe(1);
    expect(trialDaysLeft("2026-11-01T12:00:00Z", now)).toBe(0);
    expect(trialDaysLeft(null, now)).toBe(0);
  });

  test("invoice numbers interpolate year and padded counter", () => {
    expect(formatInvoiceNumber("INV-{YYYY}-{SEQ:5}", 2026, 12)).toBe("INV-2026-00012");
    expect(formatInvoiceNumber("INV/{YYYY}/{SEQ:4}", 2026, 7)).toBe("INV/2026/0007");
  });
});
