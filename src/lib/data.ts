import { toMinor } from "./money";

export type Tone = "neutral" | "good" | "warn" | "bad" | "info" | "accent";

export type Product = {
  id: string;
  name: string;
  sku: string;
  category: string;
  stock: number;
  unit: string;
  reorder: number;
  cost: number;
  price: number;
  status: "in" | "low" | "out" | "expiring";
};

export type LedgerEntry = {
  id: string;
  date: string;
  description: string;
  reference?: string;
  debit?: number;
  credit?: number;
  balance: number;
};

export const business = {
  name: "Marwa Trading",
  legalName: "Marwa Trading L.L.C.",
  city: "Dubai",
  country: "United Arab Emirates",
  currency: "AED",
  taxLabel: "VAT 5%",
  owner: "Ayesha Raza",
  initials: "AR",
  plan: "Growth",
  trialDaysLeft: 8,
  trialDaysTotal: 10,
};

export const kpis = {
  sales: 8_425_000,
  salesDelta: 0.124,
  receivables: 3_218_000,
  receivablesDelta: -0.031,
  expenses: 2_164_000,
  expensesDelta: 0.042,
  cash: 5_890_000,
  cashDelta: 0.086,
};

export const salesSeries = [582, 624, 601, 718, 765, 842];

export const salesSpark = [42, 48, 45, 55, 51, 62, 58, 66, 61, 72, 69, 84];
export const receivableSpark = [38, 36, 40, 37, 35, 33, 36, 32, 34, 31, 33, 32];
export const expenseSpark = [19, 17, 18, 21, 20, 22, 21, 23, 22, 21, 22, 22];
export const cashSpark = [44, 46, 45, 49, 47, 52, 50, 55, 54, 58, 56, 59];

export const monthLabels = ["Jun", "Jul", "Aug", "Sep", "Oct", "Nov"];
export const revenueByMonth = [58200, 62400, 60100, 71800, 76500, 84250];
export const expenseByMonth = [17100, 18400, 19200, 20600, 20900, 21640];

export const paymentMix = [
  { label: "Card", value: 46, tone: "var(--chart-1)" },
  { label: "Cash", value: 28, tone: "var(--chart-2)" },
  { label: "Bank transfer", value: 16, tone: "var(--chart-3)" },
  { label: "On account", value: 10, tone: "var(--chart-5)" },
];

export const attention = [
  {
    id: "overdue",
    tone: "bad" as Tone,
    title: "6 invoices overdue",
    detail: "AED 12,480 past due",
    href: "/customers/c-1042",
  },
  {
    id: "stock",
    tone: "warn" as Tone,
    title: "4 products need attention",
    detail: "2 low · 1 out of stock · 1 expiring",
    href: "/inventory",
  },
  {
    id: "trial",
    tone: "info" as Tone,
    title: "Trial ends in 8 days",
    detail: "No card needed to keep exploring",
    href: "/pricing",
  },
];

export const recentInvoices = [
  {
    id: "INV-2026-0146",
    customer: "Ahmed Raza",
    initials: "AR",
    date: "24 Nov",
    total: 5_890_00,
    status: "Partially paid",
    tone: "warn" as Tone,
  },
  {
    id: "INV-2026-0145",
    customer: "Blue Ocean Cafe",
    initials: "BO",
    date: "24 Nov",
    total: 1_260_00,
    status: "Paid",
    tone: "good" as Tone,
  },
  {
    id: "INV-2026-0144",
    customer: "Walk-in",
    initials: "WI",
    date: "23 Nov",
    total: 320_00,
    status: "Paid",
    tone: "good" as Tone,
  },
  {
    id: "INV-2026-0143",
    customer: "Fatima Noor",
    initials: "FN",
    date: "21 Nov",
    total: 2_150_00,
    status: "Overdue",
    tone: "bad" as Tone,
  },
  {
    id: "INV-2026-0142",
    customer: "Desert Rose Salon",
    initials: "DR",
    date: "21 Nov",
    total: 980_00,
    status: "Draft",
    tone: "neutral" as Tone,
  },
];

export const topProducts = [
  { name: "Basmati Rice 5 kg", units: 295, revenue: 1_240_000, share: 0.38 },
  { name: "Sunflower Oil 1 L", units: 712, revenue: 890_000, share: 0.27 },
  { name: "Almarai Milk 1 L", units: 1_000, revenue: 725_000, share: 0.22 },
  { name: "Tea 400 g", units: 283, revenue: 510_000, share: 0.16 },
  { name: "Lays Chips 90 g", units: 640, revenue: 380_000, share: 0.12 },
];

export type Customer = {
  id: string;
  name: string;
  initials: string;
  phone: string;
  address: string;
  balance: number;
  creditLimit: number;
  since: string;
  terms: string;
};

export const customers: Customer[] = [
  {
    id: "c-1042",
    name: "Ahmed Raza",
    initials: "AR",
    phone: "+971 50 448 2210",
    address: "Al Karama, Dubai",
    balance: 842_000,
    creditLimit: 1_500_000,
    since: "Mar 2025",
    terms: "Net 30",
  },
  {
    id: "c-1043",
    name: "Fatima Noor",
    initials: "FN",
    phone: "+971 55 201 8890",
    address: "Jumeirah 1, Dubai",
    balance: 215_000,
    creditLimit: 500_000,
    since: "Jul 2025",
    terms: "Net 15",
  },
  {
    id: "c-1044",
    name: "Blue Ocean Cafe",
    initials: "BO",
    phone: "+971 4 332 7711",
    address: "Business Bay, Dubai",
    balance: 0,
    creditLimit: 2_000_000,
    since: "Jan 2026",
    terms: "Net 30",
  },
];

export const ageing = [
  { label: "Current", value: 842_000 },
  { label: "1–30 days", value: 0 },
  { label: "31–60 days", value: 0 },
  { label: "90+ days", value: 0 },
];

export const ledger: LedgerEntry[] = [
  {
    id: "l1",
    date: "01 Nov 2026",
    description: "Opening balance",
    reference: "Brought forward",
    debit: 420_000,
    balance: 420_000,
  },
  {
    id: "l2",
    date: "04 Nov 2026",
    description: "Invoice INV-2026-0140",
    reference: "Rice, oil, milk",
    debit: 248_000,
    balance: 668_000,
  },
  {
    id: "l3",
    date: "09 Nov 2026",
    description: "Payment received",
    reference: "Cash",
    credit: 300_000,
    balance: 368_000,
  },
  {
    id: "l4",
    date: "14 Nov 2026",
    description: "Invoice INV-2026-0146",
    reference: "Weekly grocery order",
    debit: 589_000,
    balance: 957_000,
  },
  {
    id: "l5",
    date: "21 Nov 2026",
    description: "Payment received",
    reference: "Bank transfer",
    credit: 115_000,
    balance: 842_000,
  },
];

export const products: Product[] = [
  {
    id: "p1",
    name: "Basmati Rice 5 kg",
    sku: "RICE-5KG",
    category: "Staples",
    stock: 6,
    unit: "bag",
    reorder: 12,
    cost: 3_400,
    price: 4_200,
    status: "low",
  },
  {
    id: "p2",
    name: "Sunflower Oil 1 L",
    sku: "OIL-SUN-1L",
    category: "Cooking",
    stock: 48,
    unit: "bottle",
    reorder: 20,
    cost: 950,
    price: 1_250,
    status: "in",
  },
  {
    id: "p3",
    name: "Almarai Milk 1 L",
    sku: "MILK-ALM-1L",
    category: "Dairy",
    stock: 9,
    unit: "carton",
    reorder: 24,
    cost: 525,
    price: 725,
    status: "low",
  },
  {
    id: "p4",
    name: "Tea 400 g",
    sku: "TEA-400",
    category: "Beverages",
    stock: 0,
    unit: "pack",
    reorder: 10,
    cost: 1_200,
    price: 1_800,
    status: "out",
  },
  {
    id: "p5",
    name: "Lays Chips 90 g",
    sku: "SNK-LAY-90",
    category: "Snacks",
    stock: 120,
    unit: "pack",
    reorder: 40,
    cost: 250,
    price: 400,
    status: "in",
  },
  {
    id: "p6",
    name: "Sugar 1 kg",
    sku: "SUG-1KG",
    category: "Staples",
    stock: 64,
    unit: "bag",
    reorder: 30,
    cost: 380,
    price: 550,
    status: "in",
  },
  {
    id: "p7",
    name: "Eggs, tray of 30",
    sku: "EGG-30",
    category: "Dairy",
    stock: 22,
    unit: "tray",
    reorder: 15,
    cost: 1_050,
    price: 1_450,
    status: "in",
  },
  {
    id: "p8",
    name: "Coca-Cola 330 ml",
    sku: "BEV-COK-330",
    category: "Beverages",
    stock: 96,
    unit: "can",
    reorder: 48,
    cost: 125,
    price: 250,
    status: "in",
  },
  {
    id: "p9",
    name: "Yoghurt 500 g",
    sku: "DAI-YOG-500",
    category: "Dairy",
    stock: 14,
    unit: "tub",
    reorder: 20,
    cost: 460,
    price: 650,
    status: "expiring",
  },
  {
    id: "p10",
    name: "Detergent 2 kg",
    sku: "HH-DET-2KG",
    category: "Household",
    stock: 31,
    unit: "box",
    reorder: 12,
    cost: 1_400,
    price: 1_950,
    status: "in",
  },
];

export const invoiceLines = [
  { id: "li1", product: "Basmati Rice 5 kg", sku: "RICE-5KG", qty: 4, price: 4_200, discount: 5, taxBp: 500 },
  { id: "li2", product: "Sunflower Oil 1 L", sku: "OIL-SUN-1L", qty: 12, price: 1_250, discount: 0, taxBp: 500 },
  { id: "li3", product: "Almarai Milk 1 L", sku: "MILK-ALM-1L", qty: 24, price: 725, discount: 0, taxBp: 500 },
  { id: "li4", product: "Tea 400 g", sku: "TEA-400", qty: 6, price: 1_800, discount: 0, taxBp: 500 },
];

export const report = {
  period: "1–30 November 2026",
  revenue: 8_425_000,
  costOfSales: 5_210_000,
  grossProfit: 3_215_000,
  expenses: 2_164_000,
  netProfit: 1_051_000,
  comparison: 0.124,
  breakdown: [
    { label: "Rice & staples", revenue: 2_640_000, cost: 1_705_000, margin: 0.354 },
    { label: "Dairy", revenue: 1_980_000, cost: 1_320_000, margin: 0.333 },
    { label: "Beverages", revenue: 1_520_000, cost: 905_000, margin: 0.405 },
    { label: "Cooking oil", revenue: 1_240_000, cost: 780_000, margin: 0.371 },
    { label: "Snacks & household", revenue: 1_045_000, cost: 500_000, margin: 0.522 },
  ],
  expenseBreakdown: [
    { label: "Rent", value: 900_000 },
    { label: "Salaries", value: 780_000 },
    { label: "Utilities", value: 214_000 },
    { label: "Transport", value: 160_000 },
    { label: "Other", value: 110_000 },
  ],
};

export type Plan = {
  id: string;
  name: string;
  tagline: string;
  monthly: number;
  featured?: boolean;
  limits: string[];
  features: string[];
};

export const plans: Plan[] = [
  {
    id: "starter",
    name: "Starter",
    tagline: "One shop, one person, everything essential.",
    monthly: 14,
    limits: ["1 business", "2 users", "500 invoices / month"],
    features: [
      "Invoices, customers and udhaar ledger",
      "Products and simple stock counts",
      "Expenses and three core reports",
      "Excel and PDF export",
      "Email support",
    ],
  },
  {
    id: "growth",
    name: "Growth",
    tagline: "The everyday plan for a busy owner.",
    monthly: 29,
    featured: true,
    limits: ["1 business", "8 users", "5,000 invoices / month"],
    features: [
      "Everything in Starter",
      "Inventory, purchasing and suppliers",
      "Profit & loss, tax summary, accountant seat",
      "Custom fields and saved views",
      "Priority support",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    tagline: "Multi-location and accountant-ready.",
    monthly: 59,
    limits: ["3 businesses", "Unlimited users", "Unlimited invoices"],
    features: [
      "Everything in Growth",
      "Full accounting and period locking",
      "Role builder and report builder",
      "API access and scheduled reports",
      "Onboarding call",
    ],
  },
];

export const adminPlans = [
  {
    id: "starter",
    name: "Starter",
    monthly: 14,
    annual: 140,
    status: "Active",
    subscribers: 186,
    mrr: 2_604,
    paddle: "pri_01hx9a…",
    trial: 10,
  },
  {
    id: "growth",
    name: "Growth",
    monthly: 29,
    annual: 290,
    status: "Active",
    subscribers: 412,
    mrr: 11_948,
    paddle: "pri_01hx9b…",
    trial: 10,
  },
  {
    id: "pro",
    name: "Pro",
    monthly: 59,
    annual: 590,
    status: "Active",
    subscribers: 94,
    mrr: 5_546,
    paddle: "pri_01hx9c…",
    trial: 10,
  },
];

export const adminBusinesses = [
  { name: "Marwa Trading", country: "AE", plan: "Growth", status: "Trialing", days: 8 },
  { name: "Noor Pharmacy", country: "AE", plan: "Pro", status: "Active", days: null },
  { name: "Cedar Salon", country: "SA", plan: "Starter", status: "Active", days: null },
  { name: "Karachi Books", country: "PK", plan: "Starter", status: "Past due", days: null },
  { name: "Gulf Hardware", country: "AE", plan: "Growth", status: "Active", days: null },
];

export function productBySku(sku: string) {
  return products.find((p) => p.sku === sku);
}

export const suggestedPrice = toMinor(29);
