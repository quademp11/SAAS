/**
 * Industry templates, as data.
 *
 * A template is copied into a business once, at the end of onboarding. After
 * that the business owns editable rows: categories, units, custom fields,
 * enabled modules and starter data. Nothing reads this file at request time
 * except the wizard preview, and there is no code branch on an industry id.
 *
 * Prices are integer minor units in the business's own currency; they are
 * starting points the owner can change.
 */

export type IndustryId = "retail" | "pharmacy" | "salon" | "other";

export type TemplateModule =
  | "dashboard"
  | "sales"
  | "customers"
  | "products"
  | "stock"
  | "reports"
  | "batches"
  | "prescriptions"
  | "appointments"
  | "staff"
  | "services";

export type TemplateQuestion = {
  id: string;
  labelKey: string;
  kind: "boolean" | "select";
  options?: readonly { value: string; labelKey: string }[];
};

export type TemplateProduct = {
  name: string;
  category: string;
  unit: string;
  priceMinor: number;
  costMinor: number;
  /** Falls back to the country's default rate when absent. */
  taxRateName?: string;
  sku?: string;
  /** Values for the template's product custom fields, keyed by their key. */
  customFields?: Record<string, string>;
};

export type IndustryTemplate = {
  id: IndustryId;
  labelKey: string;
  descriptionKey: string;
  /** Terminology, as translation keys: never a hard-coded noun in a component. */
  terminology: {
    product: string;
    customers: string;
    invoices: string;
    stock: string;
  };
  modules: readonly TemplateModule[];
  categories: readonly string[];
  units: readonly { name: string; symbol: string }[];
  customFields: readonly {
    entity: "customer" | "product" | "invoice";
    /** Stable key used by sample values and imports; never translated. */
    key: string;
    labelKey: string;
    kind: "text" | "number" | "date" | "select";
    options?: readonly string[];
  }[];
  questions: readonly TemplateQuestion[];
  sample: {
    customers: readonly { name: string; phone: string }[];
    products: readonly TemplateProduct[];
    /** Only the trades that sell time people, e.g. a salon. */
    staff: readonly { name: string; role: string }[];
    invoices: readonly {
      customer: number;
      status: "draft" | "sent" | "paid";
      lines: readonly { product: number; quantity: number }[];
    }[];
  };
};

export const INDUSTRIES: readonly IndustryTemplate[] = [
  {
    id: "retail",
    labelKey: "template.retail.label",
    descriptionKey: "template.retail.description",
    terminology: {
      product: "terminology.product",
      customers: "terminology.customers",
      invoices: "terminology.invoices",
      stock: "terminology.stock",
    },
    modules: ["dashboard", "sales", "customers", "products", "stock", "reports"],
    categories: ["category.staples", "category.dairy", "category.beverages", "category.snacks", "category.household"],
    units: [
      { name: "unit.piece", symbol: "pc" },
      { name: "unit.bag", symbol: "bag" },
      { name: "unit.pack", symbol: "pack" },
      { name: "unit.bottle", symbol: "btl" },
      { name: "unit.box", symbol: "box" },
    ],
    customFields: [{ entity: "product", key: "brand", labelKey: "field.brand", kind: "text" }],
    questions: [{ id: "track_stock", labelKey: "onboarding.industry.stock", kind: "boolean" }],
    sample: {
      customers: [
        { name: "Ahmed Raza", phone: "+971 50 448 2210" },
        { name: "Blue Ocean Cafe", phone: "+971 4 332 7711" },
        { name: "Fatima Noor", phone: "+971 55 201 8890" },
      ],
      products: [
        { name: "Basmati Rice 5 kg", category: "category.staples", unit: "bag", priceMinor: 4200, costMinor: 3400, sku: "RICE-5KG", customFields: { brand: "Falak" } },
        { name: "Sunflower Oil 1 L", category: "category.staples", unit: "bottle", priceMinor: 1250, costMinor: 950, sku: "OIL-SUN-1L", customFields: { brand: "Sunfield" } },
        { name: "Milk 1 L", category: "category.dairy", unit: "carton", priceMinor: 725, costMinor: 525, sku: "MILK-1L", customFields: { brand: "Al Rawabi" } },
        { name: "Tea 400 g", category: "category.beverages", unit: "pack", priceMinor: 1800, costMinor: 1200, sku: "TEA-400", customFields: { brand: "Lipton" } },
        { name: "Chips 90 g", category: "category.snacks", unit: "pack", priceMinor: 400, costMinor: 250, sku: "CHIPS-90", customFields: { brand: "Kitco" } },
        { name: "Detergent 2 kg", category: "category.household", unit: "box", priceMinor: 1950, costMinor: 1400, sku: "DET-2KG", customFields: { brand: "Ariel" } },
      ],
      staff: [],
      invoices: [
        { customer: 0, status: "sent", lines: [{ product: 0, quantity: 2 }, { product: 2, quantity: 6 }] },
        { customer: 1, status: "paid", lines: [{ product: 1, quantity: 12 }, { product: 3, quantity: 4 }] },
      ],
    },
  },
  {
    id: "pharmacy",
    labelKey: "template.pharmacy.label",
    descriptionKey: "template.pharmacy.description",
    terminology: {
      product: "terminology.product",
      customers: "terminology.customers",
      invoices: "terminology.invoices",
      stock: "terminology.stock",
    },
    modules: [
      "dashboard",
      "sales",
      "customers",
      "products",
      "stock",
      "batches",
      "prescriptions",
      "reports",
    ],
    categories: [
      "category.medicines",
      "category.prescription",
      "category.personalCare",
      "category.household",
    ],
    units: [
      { name: "unit.box", symbol: "box" },
      { name: "unit.strip", symbol: "strip" },
      { name: "unit.bottle", symbol: "btl" },
      { name: "unit.piece", symbol: "pc" },
    ],
    customFields: [
      { entity: "product", key: "batchNumber", labelKey: "field.batchNumber", kind: "text" },
      { entity: "product", key: "expiryDate", labelKey: "field.expiryDate", kind: "date" },
      { entity: "invoice", key: "prescriptionRef", labelKey: "field.prescriptionRef", kind: "text" },
    ],
    questions: [
      { id: "prescriptions", labelKey: "onboarding.industry.prescription", kind: "boolean" },
      { id: "batches", labelKey: "onboarding.industry.batches", kind: "boolean" },
    ],
    sample: {
      customers: [
        { name: "Hassan Ali", phone: "+971 50 112 3344" },
        { name: "Mariam Saleh", phone: "+971 52 778 9900" },
        { name: "Rashid Clinic", phone: "+971 4 220 1188" },
      ],
      products: [
        { name: "Paracetamol 500 mg (20)", category: "category.medicines", unit: "strip", priceMinor: 450, costMinor: 280, sku: "PARA-500-20", customFields: { batchNumber: "PCM-26A14", expiryDate: "2027-06-30" } },
        { name: "Amoxicillin 500 mg (21)", category: "category.prescription", unit: "box", priceMinor: 2850, costMinor: 2100, sku: "AMOX-500-21", customFields: { batchNumber: "AMX-26B07", expiryDate: "2027-02-28" } },
        { name: "Vitamin D3 1000 IU", category: "category.personalCare", unit: "bottle", priceMinor: 3200, costMinor: 2400, sku: "VITD-1000", customFields: { batchNumber: "VD3-26C11", expiryDate: "2028-01-31" } },
        { name: "Antiseptic 250 ml", category: "category.personalCare", unit: "bottle", priceMinor: 1150, costMinor: 800, sku: "ANTI-250", customFields: { batchNumber: "ANT-26D03", expiryDate: "2027-09-30" } },
        { name: "Surgical masks (50)", category: "category.household", unit: "box", priceMinor: 1900, costMinor: 1250, sku: "MASK-50", customFields: { batchNumber: "MSK-26E22", expiryDate: "2029-12-31" } },
      ],
      staff: [],
      invoices: [
        { customer: 0, status: "paid", lines: [{ product: 0, quantity: 2 }, { product: 3, quantity: 1 }] },
        { customer: 2, status: "sent", lines: [{ product: 1, quantity: 10 }, { product: 4, quantity: 5 }] },
      ],
    },
  },
  {
    id: "salon",
    labelKey: "template.salon.label",
    descriptionKey: "template.salon.description",
    terminology: {
      product: "terminology.service",
      customers: "terminology.customers",
      invoices: "terminology.invoices",
      stock: "terminology.staff",
    },
    modules: ["dashboard", "sales", "customers", "services", "appointments", "staff", "reports"],
    categories: ["category.hair", "category.nails", "category.skin"],
    units: [
      { name: "unit.visit", symbol: "visit" },
      { name: "unit.hour", symbol: "hr" },
    ],
    customFields: [{ entity: "invoice", key: "stylist", labelKey: "field.stylist", kind: "text" }],
    questions: [
      {
        id: "staff",
        labelKey: "onboarding.industry.staff",
        kind: "select",
        options: [
          { value: "1", labelKey: "onboarding.industry.staff1" },
          { value: "2-3", labelKey: "onboarding.industry.staff2" },
          { value: "4-8", labelKey: "onboarding.industry.staff3" },
          { value: "9+", labelKey: "onboarding.industry.staff4" },
        ],
      },
    ],
    sample: {
      customers: [
        { name: "Layla Ahmed", phone: "+971 55 660 1122" },
        { name: "Sara Khan", phone: "+971 50 334 9988" },
        { name: "Omar Farooq", phone: "+971 52 115 7766" },
      ],
      products: [
        { name: "Haircut & finish", category: "category.hair", unit: "visit", priceMinor: 12000, costMinor: 0 },
        { name: "Colour treatment", category: "category.hair", unit: "hour", priceMinor: 32000, costMinor: 4500 },
        { name: "Manicure", category: "category.nails", unit: "visit", priceMinor: 8500, costMinor: 800 },
        { name: "Facial", category: "category.skin", unit: "hour", priceMinor: 18000, costMinor: 1200 },
      ],
      staff: [
        { name: "Aisha Rahman", role: "Senior stylist" },
        { name: "Bilal Khan", role: "Barber" },
        { name: "Nadia Yusuf", role: "Nail technician" },
      ],
      invoices: [
        { customer: 0, status: "paid", lines: [{ product: 0, quantity: 1 }, { product: 2, quantity: 1 }] },
        { customer: 1, status: "sent", lines: [{ product: 1, quantity: 2 }] },
      ],
    },
  },
  {
    id: "other",
    labelKey: "template.other.label",
    descriptionKey: "template.other.description",
    terminology: {
      product: "terminology.product",
      customers: "terminology.customers",
      invoices: "terminology.invoices",
      stock: "terminology.stock",
    },
    modules: ["dashboard", "sales", "customers", "reports"],
    categories: ["category.general"],
    units: [
      { name: "unit.piece", symbol: "pc" },
      { name: "unit.hour", symbol: "hr" },
    ],
    customFields: [],
    questions: [],
    sample: {
      customers: [
        { name: "Sample Customer A", phone: "" },
        { name: "Sample Customer B", phone: "" },
      ],
      products: [
        { name: "Sample item", category: "category.general", unit: "piece", priceMinor: 5000, costMinor: 0 },
      ],
      staff: [],
      invoices: [{ customer: 0, status: "draft", lines: [{ product: 0, quantity: 1 }] }],
    },
  },
];

export function findIndustry(id: string | null | undefined): IndustryTemplate {
  return INDUSTRIES.find((entry) => entry.id === id) ?? INDUSTRIES[INDUSTRIES.length - 1]!;
}

export function isIndustryId(value: string): value is IndustryId {
  return INDUSTRIES.some((entry) => entry.id === value);
}
