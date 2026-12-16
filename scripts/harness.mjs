/**
 * A throwaway account for the browser scripts.
 *
 * No seeded database: the harness signs up through the API, reads the
 * verification link from the outbox, signs in, creates a business with real
 * documents, and returns the ids the screens need. Every run uses a new email,
 * so the scripts never depend on data another run left behind.
 */

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

export const BASE = process.env.SHOT_BASE ?? "http://127.0.0.1:3100";
const OUTBOX = process.env.EMAIL_OUTBOX_DIR ?? "/tmp/outbox";
const CRON_SECRET = process.env.EMAIL_CRON_SECRET ?? "ci-email-cron-secret";

async function api(pathname, body, init = {}) {
  const response = await fetch(BASE + pathname, {
    method: init.method ?? (body === undefined ? "GET" : "POST"),
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { raw: text };
  }
  if (!response.ok) {
    throw new Error(`${init.method ?? "POST"} ${pathname} → ${response.status}: ${parsed?.error?.message ?? text.slice(0, 200)}`);
  }
  return parsed;
}

async function runCron() {
  // The queue holds the mail; the cron turn writes it to the file outbox.
  const response = await fetch(`${BASE}/api/email/cron`, {
    method: "POST",
    headers: { "x-email-cron-secret": CRON_SECRET },
  });
  if (!response.ok) throw new Error(`email cron → ${response.status}`);
}

async function verificationToken(email) {
  await runCron();

  const files = (await readdir(OUTBOX).catch(() => []))
    .filter((name) => name.endsWith(".json") && name.includes(email.replace(/[^a-zA-Z0-9@._-]/g, "_")))
    .sort()
    .reverse();
  for (const file of files) {
    const message = JSON.parse(await readFile(path.join(OUTBOX, file), "utf8"));
    const match = `${message.text ?? ""}\n${message.html ?? ""}`.match(/token=([A-Za-z0-9._~-]+)/);
    if (match) return decodeURIComponent(match[1]);
  }
  throw new Error(`no verification mail for ${email} in ${OUTBOX}`);
}

/**
 * A verified, signed-in user with no business yet. The onboarding wizard's own
 * screens need this; `buildSession` completes onboarding for every other use.
 */
export async function buildUser(browser, options = {}) {
  const stamp = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;
  const email = `wizard-${stamp}@example.test`;
  const password = "wizard-password-1234";

  await api("/api/auth/signup", { email, password });
  const token = await verificationToken(email);
  await api("/api/auth/verify-email", { token });

  const context = await browser.newContext({
    viewport: options.viewport ?? { width: 1440, height: 960 },
    colorScheme: options.colorScheme ?? "light",
    reducedMotion: "reduce",
  });
  if (options.theme) {
    await context.addInitScript((theme) => localStorage.setItem("theme", theme), options.theme);
  }

  const login = await context.request.post(`${BASE}/api/auth/login`, { data: { email, password } });
  if (!login.ok()) throw new Error(`login → ${login.status()}`);

  return { email, password, context };
}

/**
 * Sign in and build a small but real business: two customers, one invoice with
 * VAT, an opening balance, a partial payment and a credit note.
 */
export async function buildSession(browser, options = {}) {
  const stamp = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;
  const email = `harness-${stamp}@example.test`;
  const password = "harness-password-1234";
  const businessName = `Harness Trading ${stamp.slice(-5)}`;
  const country = options.country ?? "AE";
  const currency = options.currency ?? "AED";
  const timezone = options.timezone ?? "Asia/Dubai";

  await api("/api/auth/signup", { email, password });
  const token = await verificationToken(email);
  await api("/api/auth/verify-email", { token });

  const context = await browser.newContext({
    viewport: options.viewport ?? { width: 1440, height: 960 },
    colorScheme: options.colorScheme ?? "light",
    reducedMotion: "reduce",
  });
  if (options.theme) {
    await context.addInitScript((theme) => localStorage.setItem("theme", theme), options.theme);
  }

  const login = await context.request.post(`${BASE}/api/auth/login`, { data: { email, password } });
  if (!login.ok()) throw new Error(`login → ${login.status()}`);

  const draft = await sessionApi(context, "/api/onboarding", {
    name: businessName,
    country,
    currency,
    timezone,
    industry: "other",
    step: 5,
  });
  const businessId = draft.businessId;

  const onboarding = {
    name: businessName,
    country,
    currency,
    timezone,
    taxInclusive: false,
    taxRates: [{ name: "VAT", rateBp: 500, isDefault: true }],
    fiscalYearStartMonth: 1,
    invoiceNumberFormat: "INV-{YYYY}-{SEQ:5}",
    dateFormat: "DD MMM YYYY",
    numberFormat: "1,234.56",
    industry: "other",
    industryAnswers: {},
    sampleData: false,
    step: 5,
  };
  await sessionApi(context, `/api/onboarding/${businessId}/complete`, onboarding);

  if (options.empty) {
    return { email, businessId, businessName, customerId: null, otherCustomerId: null, invoiceId: null, methodId: null, context };
  }

  const customers = await scoped(context, businessId, "GET", "/api/businesses/" + businessId + "/customers");
  let customerId = customers.customers?.[0]?.id;
  if (!customerId) {
    const created = await scoped(context, businessId, "POST", `/api/businesses/${businessId}/customers`, {
      name: "Amina Traders",
      phone: "+971 50 123 4567",
      email: "amina@example.test",
    });
    customerId = created.customer.id;
  }
  const second = await scoped(context, businessId, "POST", `/api/businesses/${businessId}/customers`, {
    name: "Blue Ocean Cafe",
    phone: "+971 50 987 6543",
  });

  await scoped(context, businessId, "POST", `/api/businesses/${businessId}/products`, {
    name: "Harness Item",
    priceMinor: 10000,
  });

  const issued = await scoped(context, businessId, "POST", `/api/businesses/${businessId}/invoices`, {
    customerId,
    lines: [{ quantity: "2", unitPriceMinor: "10000", taxRateBp: 500, taxName: "VAT" }],
  });
  const invoiceId = issued.invoice.id;
  await scoped(context, businessId, "POST", `/api/businesses/${businessId}/invoices/${invoiceId}/finalize`, {});

  const methods = await scoped(context, businessId, "GET", `/api/businesses/${businessId}/payment-methods`);
  const methodId = methods.methods?.[0]?.id;
  if (methodId) {
    await scoped(context, businessId, "POST", `/api/businesses/${businessId}/payments`, {
      methodId,
      amountMinor: "5000",
      customerId,
      allocations: [{ invoiceId, amountMinor: "5000" }],
    });
  }

  await scoped(context, businessId, "POST", `/api/businesses/${businessId}/customers/${customerId}/opening-balance`, {
    amountMinor: "1200",
    asOfDate: new Date().toISOString().slice(0, 10),
    reason: "Balance carried from the notebook",
    idempotencyKey: `harness-opening-${stamp}`,
  });

  return {
    email,
    businessId,
    businessName,
    customerId,
    otherCustomerId: second.customer.id,
    invoiceId,
    methodId,
    context,
  };
}

async function sessionApi(context, pathname, body) {
  return scoped(context, null, "POST", pathname, body);
}

async function scoped(context, businessId, method, pathname, body) {
  const response = await context.request.fetch(BASE + pathname, {
    method,
    data: body,
    headers: { "content-type": "application/json" },
  });
  const text = await response.text();
  const parsed = text ? JSON.parse(text) : {};
  if (!response.ok()) {
    throw new Error(`${method} ${pathname} → ${response.status()}: ${parsed?.error?.message ?? text.slice(0, 200)}`);
  }
  return parsed;
}
