/** Plan cards shown on the public pricing page. Marketing copy, not live data. */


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

