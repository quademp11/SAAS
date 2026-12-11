/** Shapes the sales screens read from the API. */

export type InvoiceStatus = "draft" | "finalized" | "partly_paid" | "paid" | "overdue" | "credited" | "voided";

export type InvoiceLineDto = {
  id: string;
  productId: string | null;
  productName: string;
  sku: string;
  unit: string;
  description: string;
  quantity: string;
  unitPriceMinor: string;
  discountMinor: string;
  netMinor: string;
  taxRateBp: number;
  taxName: string;
  taxMinor: string;
  totalMinor: string;
  taxInclusive: boolean;
};

export type InvoiceDto = {
  id: string;
  number: string | null;
  series: string;
  status: InvoiceStatus;
  customerId: string | null;
  customerName: string;
  customerTaxNumber: string;
  customerAddress: string;
  issueDate: string;
  dueDate: string | null;
  currency: string;
  notes: string;
  taxInclusive: boolean;
  paymentTermsDays: number;
  subtotalMinor: string;
  discountMinor: string;
  netMinor: string;
  taxMinor: string;
  totalMinor: string;
  paidMinor: string;
  creditedMinor: string;
  balanceMinor: string;
  creditableMinor: string;
  finalizedAt: string | null;
  voided: boolean;
  totalsLabel: { total: string; balance: string; net: string; tax: string };
  taxes: { rateBp: number; name: string; netMinor: string; taxMinor: string }[];
  lines: InvoiceLineDto[];
  payments: { id: string; paidOn: string; amountMinor: string; methodName: string; reference: string; reversed: boolean }[];
  creditNotes: { id: string; number: string; issueDate: string; totalMinor: string; reason: string }[];
  publicLink: { active: boolean; createdAt: string | null } | null;
};

export type PaymentMethodDto = { id: string; name: string; kind: string; accountName: string; active: boolean };

export type CustomerDto = { id: string; name: string; phone: string; email: string };

export type ProductDto = { id: string; name: string; sku: string; unit: string; priceMinor: string; taxRateBp?: number };

export function statusTone(status: InvoiceStatus): "neutral" | "good" | "warn" | "bad" | "info" {
  switch (status) {
    case "paid":
      return "good";
    case "partly_paid":
      return "info";
    case "overdue":
      return "bad";
    case "credited":
    case "voided":
      return "warn";
    case "draft":
      return "neutral";
    default:
      return "neutral";
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
  });
  const body = (await response.json().catch(() => ({}))) as { error?: { message?: string } } & T;
  if (!response.ok) throw new Error(body.error?.message ?? "That did not work. Try again.");
  return body;
}
