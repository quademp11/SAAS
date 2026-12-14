"use client";

import { CalendarDays, Paperclip, Plus, ReceiptText, Repeat } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, Dialog, EmptyState, Field, Input, PageHeader, Select, Switch, toast } from "@/components/ui";
import { formatMoney } from "@/domain/money";
import { t } from "@/lib/i18n";
import { useActiveBusiness } from "@/lib/live-business";

type Expense = {
  id: string;
  spentOn: string;
  status: "pending" | "posted" | "rejected";
  categoryId: string;
  categoryName: string;
  accountId: string;
  accountName: string;
  payee: string;
  description: string;
  reference: string;
  amountMinor: string;
  netMinor: string;
  taxMinor: string;
  taxRateBp: number;
  taxRecoverable: boolean;
  currency: string;
  reversesExpenseId: string | null;
  reversedByExpenseId: string | null;
  journalEntryId: string | null;
  rejectionReason: string;
  attachments: { id: string; filename: string; href: string }[];
};

type Category = { id: string; name: string; accountCode: string; accountName: string };
type Account = { id: string; code: string; name: string; balanceMinor: string; balanceLabel: string };
type Template = {
  id: string;
  categoryId: string;
  categoryName: string;
  accountName: string;
  amountMinor: string;
  frequency: "daily" | "weekly" | "monthly" | "yearly";
  nextRunOn: string;
  lastRunOn: string | null;
  active: boolean;
  lastError: string;
  failureCount: number;
  payee: string;
};
type Totals = { amountMinor: string; taxMinor: string; netMinor: string; pendingCount: number };

const WRITE_ROLES = ["owner", "admin", "manager"];

function minorFromInput(value: string, currency: string): number | null {
  const cleaned = value.trim().replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{1,3})?$/.test(cleaned)) return null;
  const exponent = currency === "KWD" || currency === "BHD" || currency === "OMR" ? 3 : 2;
  const [whole = "0", fraction = ""] = cleaned.split(".");
  return Number(`${whole}${fraction.padEnd(exponent, "0").slice(0, exponent)}`);
}

export default function ExpensesPage() {
  const { business } = useActiveBusiness();
  const businessId = business?.id;
  const currency = business?.currency ?? "AED";
  const role = business?.role ?? "viewer";
  const canWrite = WRITE_ROLES.includes(role);

  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [threshold, setThreshold] = useState("0");
  const [recoverable, setRecoverable] = useState(true);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [reversing, setReversing] = useState<Expense | null>(null);
  const [reverseDate, setReverseDate] = useState(new Date().toISOString().slice(0, 10));
  const [reverseReason, setReverseReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [thresholdDraft, setThresholdDraft] = useState("");

  const load = useCallback(async () => {
    if (!businessId) return;
    setLoading(true);
    try {
      const [listResponse, categoryResponse, accountResponse, templateResponse, settingsResponse] = await Promise.all([
        fetch(`/api/businesses/${businessId}/expenses`, { cache: "no-store" }),
        fetch(`/api/businesses/${businessId}/expense-categories`, { cache: "no-store" }),
        fetch(`/api/businesses/${businessId}/accounts`, { cache: "no-store" }),
        fetch(`/api/businesses/${businessId}/expense-templates`, { cache: "no-store" }),
        fetch(`/api/businesses/${businessId}/expenses/settings`, { cache: "no-store" }),
      ]);
      if (listResponse.ok) {
        const body = (await listResponse.json()) as { expenses: Expense[]; totals: Totals };
        setExpenses(body.expenses ?? []);
        setTotals(body.totals ?? null);
      }
      if (categoryResponse.ok) {
        setCategories(((await categoryResponse.json()) as { categories: Category[] }).categories ?? []);
      }
      if (accountResponse.ok) {
        setAccounts(((await accountResponse.json()) as { accounts: Account[] }).accounts ?? []);
      }
      if (templateResponse.ok) {
        setTemplates(((await templateResponse.json()) as { templates: Template[] }).templates ?? []);
      }
      if (settingsResponse.ok) {
        const settings = (await settingsResponse.json()) as { thresholdMinor: string; taxRecoverable: boolean };
        setThreshold(settings.thresholdMinor ?? "0");
        setThresholdDraft(
          !settings.thresholdMinor || settings.thresholdMinor === "0"
            ? ""
            : String(Number(settings.thresholdMinor) / 100),
        );
        setRecoverable(settings.taxRecoverable ?? true);
      }
    } finally {
      setLoading(false);
    }
  }, [businessId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function approve(expenseId: string) {
    if (!businessId) return;
    const response = await fetch(`/api/businesses/${businessId}/expenses/${expenseId}/approve`, { method: "POST" });
    if (response.ok) toast(t("expenses.approved"));
    await load();
  }

  async function reject(expenseId: string) {
    if (!businessId) return;
    const response = await fetch(`/api/businesses/${businessId}/expenses/${expenseId}/reject`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason: "Rejected from the expense list" }),
    });
    if (response.ok) toast(t("expenses.rejected"));
    await load();
  }

  async function toggleTemplate(templateId: string, active: boolean) {
    if (!businessId) return;
    await fetch(`/api/businesses/${businessId}/expense-templates/${templateId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ active }),
    });
    await load();
  }

  async function saveSettings() {
    if (!businessId) return;
    const minor = thresholdDraft.trim() === "" ? 0 : minorFromInput(thresholdDraft, currency);
    if (minor === null) return;
    const response = await fetch(`/api/businesses/${businessId}/expenses/settings`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ approvalThresholdMinor: String(minor), taxRecoverable: recoverable }),
    });
    if (response.ok) toast(t("expenses.settings.saved"));
    await load();
  }

  async function reverse() {
    if (!businessId || !reversing) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/businesses/${businessId}/expenses/${reversing.id}/reverse`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reversedOn: reverseDate, reason: reverseReason.trim() || undefined }),
      });
      if (response.ok) {
        toast(t("expenses.reversed"));
        setReversing(null);
        setReverseReason("");
        await load();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow={t("expenses.eyebrow")}
        title={t("expenses.title")}
        subtitle={t("expenses.subtitle")}
        actions={
          <>
            <a className="btn btn-ghost btn-sm" href={businessId ? `/api/businesses/${businessId}/expenses/export` : "#"}>
              {t("expenses.exportPdf")}
            </a>
            <a
              className="btn btn-ghost btn-sm"
              href={businessId ? `/api/businesses/${businessId}/expenses/export?format=xlsx` : "#"}
            >
              {t("expenses.exportXlsx")}
            </a>
            {canWrite ? (
              <Button variant="primary" icon={Plus} onClick={() => setOpen(true)}>
                {t("expenses.new")}
              </Button>
            ) : null}
          </>
        }
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Card className="card-pad">
          <div className="text-[12px] font-medium text-muted">{t("expenses.total")}</div>
          <div className="tnum mt-1.5 text-[24px] font-semibold text-ink" data-testid="expenses-total">
            {formatMoney(BigInt(totals?.amountMinor ?? "0"), currency)}
          </div>
        </Card>
        <Card className="card-pad">
          <div className="text-[12px] font-medium text-muted">{t("expenses.tax")}</div>
          <div className="tnum mt-1.5 text-[24px] font-semibold text-ink">
            {formatMoney(BigInt(totals?.taxMinor ?? "0"), currency)}
          </div>
        </Card>
        <Card className="card-pad">
          <div className="text-[12px] font-medium text-muted">{t("expenses.pending")}</div>
          <div className="tnum mt-1.5 text-[24px] font-semibold text-ink">{totals?.pendingCount ?? 0}</div>
        </Card>
      </div>

      <Card pad={false} className="overflow-hidden">
        {loading ? (
          <div className="px-5 py-10 text-center text-[13px] text-muted">{t("common.loading")}</div>
        ) : expenses.length === 0 ? (
          <EmptyState
            icon={ReceiptText}
            title={t("expenses.emptyTitle")}
            body={t("expenses.emptyBody")}
            action={
              canWrite ? (
                <Button icon={Plus} onClick={() => setOpen(true)}>
                  {t("expenses.new")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            {/* A phone gets one card per expense: the wide table would cut off
                the date, the category and the payee. */}
            <ul className="divide-y divide-[var(--line)] sm:hidden">
              {expenses.map((expense) => (
                <li key={expense.id} className="px-4 py-3" data-testid="expense-card">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-ink">{expense.categoryName}</div>
                      <div className="text-[11.5px] text-muted">
                        {expense.spentOn} · {expense.payee || expense.description || "—"} · {expense.accountName}
                      </div>
                    </div>
                    <div className="shrink-0 text-end">
                      <div className="tnum text-[13px] font-semibold text-ink">
                        {expense.reversesExpenseId ? "−" : ""}
                        {formatMoney(BigInt(expense.amountMinor), currency)}
                      </div>
                      <Badge
                        tone={expense.status === "posted" ? "good" : expense.status === "pending" ? "warn" : "bad"}
                        dot
                      >
                        {t(`expenses.status.${expense.status}`)}
                      </Badge>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {expense.attachments.length > 0 ? (
                      <a className="btn btn-ghost btn-sm" href={expense.attachments[0]!.href}>
                        <Paperclip className="h-3 w-3" aria-hidden />
                        {expense.attachments[0]!.filename}
                      </a>
                    ) : null}
                    {expense.status === "pending" ? (
                      <>
                        <Button size="sm" variant="ghost" onClick={() => void approve(expense.id)}>
                          {t("expenses.approve")}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => void reject(expense.id)}>
                          {t("expenses.reject")}
                        </Button>
                      </>
                    ) : expense.status === "posted" && !expense.reversesExpenseId && !expense.reversedByExpenseId && canWrite ? (
                      <Button size="sm" variant="ghost" onClick={() => setReversing(expense)}>
                        {t("expenses.reverse")}
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>

            <div className="hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[760px] text-start text-[12.5px]">
              <thead>
                <tr className="border-b border-line text-[11px] uppercase tracking-[0.05em] text-muted">
                  <th className="px-4 py-3 text-start font-medium">{t("expenses.col.date")}</th>
                  <th className="px-4 py-3 text-start font-medium">{t("expenses.col.category")}</th>
                  <th className="px-4 py-3 text-start font-medium">{t("expenses.col.payee")}</th>
                  <th className="px-4 py-3 text-start font-medium">{t("expenses.col.account")}</th>
                  <th className="px-4 py-3 text-end font-medium">{t("expenses.col.total")}</th>
                  <th className="px-4 py-3 text-start font-medium">{t("expenses.col.status")}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {expenses.map((expense) => (
                  <tr key={expense.id} className="border-b border-line last:border-0" data-testid="expense-row">
                    <td className="whitespace-nowrap px-4 py-3 text-ink-2">{expense.spentOn}</td>
                    <td className="px-4 py-3">
                      <span className="font-medium text-ink">{expense.categoryName}</span>
                      {expense.attachments.length > 0 ? (
                        <a
                          className="ms-2 inline-flex items-center gap-1 text-[11.5px] text-[var(--accent-soft-ink)]"
                          href={expense.attachments[0]!.href}
                          title={expense.attachments[0]!.filename}
                        >
                          <Paperclip className="h-3 w-3" aria-hidden />
                          {expense.attachments[0]!.filename}
                        </a>
                      ) : null}
                      {expense.reference ? (
                        <span className="block text-[11px] text-muted">{expense.reference}</span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-ink-2">{expense.payee || expense.description || "—"}</td>
                    <td className="px-4 py-3 text-ink-2">{expense.accountName}</td>
                    <td className="tnum whitespace-nowrap px-4 py-3 text-end font-medium text-ink">
                      {expense.reversesExpenseId ? "−" : ""}
                      {formatMoney(BigInt(expense.amountMinor), currency)}
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        tone={expense.status === "posted" ? "good" : expense.status === "pending" ? "warn" : "bad"}
                        dot
                      >
                        {t(`expenses.status.${expense.status}`)}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-end">
                      {expense.status === "pending" ? (
                        <span className="inline-flex gap-1">
                          <Button size="sm" variant="ghost" onClick={() => void approve(expense.id)}>
                            {t("expenses.approve")}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => void reject(expense.id)}>
                            {t("expenses.reject")}
                          </Button>
                        </span>
                      ) : expense.status === "posted" && !expense.reversesExpenseId && !expense.reversedByExpenseId && canWrite ? (
                        <Button size="sm" variant="ghost" onClick={() => setReversing(expense)}>
                          {t("expenses.reverse")}
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </>
        )}
      </Card>

      {/* --------------------------------------------------------- recurring */}
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card className="card-pad">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                <Repeat className="h-4 w-4" aria-hidden />
                {t("expenses.recurring.title")}
              </h2>
              <p className="mt-1 text-[12px] text-muted">{t("expenses.recurring.hint")}</p>
            </div>
            {canWrite ? (
              <Button size="sm" onClick={() => setTemplateOpen(true)}>
                {t("expenses.recurring.new")}
              </Button>
            ) : null}
          </div>
          {templates.length === 0 ? (
            <p className="mt-4 text-[12.5px] text-muted">{t("expenses.recurring.none")}</p>
          ) : (
            <ul className="mt-4 space-y-3">
              {templates.map((template) => (
                <li key={template.id} className="rounded-[10px] border border-line px-3 py-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate text-[12.5px] font-medium text-ink">
                        {template.categoryName} · {formatMoney(BigInt(template.amountMinor), currency)}
                      </div>
                      <div className="text-[11.5px] text-muted">
                        {t(`expenses.recurring.${template.frequency}`)} · {t("expenses.recurring.nextRun")}{" "}
                        {template.nextRunOn} · {template.accountName}
                      </div>
                    </div>
                    {canWrite ? (
                      <Switch
                        checked={template.active}
                        label={`${template.categoryName}: ${t("common.active")}`}
                        onChange={(next) => void toggleTemplate(template.id, next)}
                      />
                    ) : null}
                  </div>
                  {template.lastError ? (
                    <p className="mt-1.5 text-[11.5px] font-medium text-[var(--bad)]">
                      {t("expenses.recurring.failed", { message: template.lastError })}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="card-pad">
          <h2 className="text-[14px] font-semibold text-ink">{t("expenses.settings.title")}</h2>
          <div className="mt-3 space-y-3">
            <Field label={t("expenses.settings.limit")} htmlFor="approval-limit" hint={t("expenses.settings.limitHint")}>
              <Input
                id="approval-limit"
                inputMode="decimal"
                value={thresholdDraft}
                disabled={!canWrite}
                onChange={(event) => setThresholdDraft(event.target.value)}
                placeholder="0"
              />
            </Field>
            <label className="flex items-center justify-between gap-3 text-[12.5px] text-ink">
              <span>{t("expenses.settings.recoverable")}</span>
              <Switch
                checked={recoverable}
                label={t("expenses.settings.recoverable")}
                onChange={(next) => setRecoverable(next)}
              />
            </label>
            {canWrite ? (
              <Button size="sm" onClick={() => void saveSettings()}>
                {t("common.save")}
              </Button>
            ) : null}
          </div>
        </Card>
      </div>

      <ExpenseDialog
        open={open}
        onClose={() => setOpen(false)}
        categories={categories}
        accounts={accounts}
        currency={currency}
        onSaved={() => void load()}
        onCategory={(category) => setCategories((current) => [...current, category])}
      />
      <TemplateDialog
        open={templateOpen}
        onClose={() => setTemplateOpen(false)}
        categories={categories}
        accounts={accounts}
        currency={currency}
        onSaved={() => void load()}
      />
      <Dialog open={reversing !== null} onClose={() => setReversing(null)} label={t("expenses.reverseTitle")}>
        <div className="p-5">
          <h2 className="text-[15px] font-semibold text-ink">{t("expenses.reverseTitle")}</h2>
          <div className="mt-3 space-y-3">
            <Field label={t("expenses.reverseDate")} htmlFor="reverse-date">
              <Input id="reverse-date" type="date" value={reverseDate} onChange={(event) => setReverseDate(event.target.value)} />
            </Field>
            <Field label={t("expenses.reverseReason")} htmlFor="reverse-reason">
              <Input id="reverse-reason" value={reverseReason} onChange={(event) => setReverseReason(event.target.value)} />
            </Field>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setReversing(null)}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" onClick={() => void reverse()} disabled={busy}>
              {t("expenses.reverseConfirm")}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

/* ------------------------------------------------------------------ dialogs */

function ExpenseDialog({
  open,
  onClose,
  categories,
  accounts,
  currency,
  onSaved,
  onCategory,
}: {
  open: boolean;
  onClose: () => void;
  categories: Category[];
  accounts: Account[];
  currency: string;
  onSaved: () => void;
  onCategory: (category: Category) => void;
}) {
  const business = useActiveBusiness().business;
  const businessId = business?.id;
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [taxRate, setTaxRate] = useState("0");
  const [recoverable, setRecoverable] = useState(true);
  const [payee, setPayee] = useState("");
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [newCategory, setNewCategory] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setCategoryId(categories[0]?.id ?? "");
    setAccountId(accounts[0]?.id ?? "");
    setError("");
  }, [open, categories, accounts]);

  const addCategory = async () => {
    if (!businessId || newCategory.trim() === "") return;
    const response = await fetch(`/api/businesses/${businessId}/expense-categories`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: newCategory.trim() }),
    });
    const body = (await response.json().catch(() => ({}))) as { category?: Category; error?: { message?: string } };
    if (!response.ok || !body.category) {
      setError(body.error?.message ?? t("common.error"));
      return;
    }
    onCategory(body.category);
    setCategoryId(body.category.id);
    setNewCategory("");
  };

  const save = async () => {
    if (!businessId) return;
    const amountMinor = minorFromInput(amount, currency);
    if (amountMinor === null) {
      setError(t("expenses.field.amount"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/businesses/${businessId}/expenses`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          categoryId,
          amountMinor: String(amountMinor),
          spentOn: date,
          taxRateBp: Math.round(Number(taxRate || "0") * 100),
          taxRecoverable: recoverable,
          payee: payee.trim() || undefined,
          accountId,
          reference: reference.trim() || undefined,
          notes: notes.trim() || undefined,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        expense?: { id: string; status: string };
        error?: { message?: string };
      };
      if (!response.ok || !body.expense) {
        setError(body.error?.message ?? t("common.error"));
        return;
      }
      if (file) {
        const form = new FormData();
        form.append("file", file);
        const upload = await fetch(`/api/businesses/${businessId}/expenses/${body.expense.id}/attachments`, {
          method: "POST",
          body: form,
        });
        if (!upload.ok) {
          const uploadBody = (await upload.json().catch(() => ({}))) as { error?: { message?: string } };
          setError(uploadBody.error?.message ?? t("common.error"));
          onSaved();
          return;
        }
      }
      toast(body.expense.status === "pending" ? t("expenses.pendingNotice") : t("expenses.saved"));
      onSaved();
      onClose();
      setAmount("");
      setPayee("");
      setReference("");
      setNotes("");
      setFile(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} label={t("expenses.new")} width={560}>
      <div className="flex max-h-[78dvh] flex-col">
        <div className="min-h-0 overflow-y-auto p-5">
        <h2 className="text-[15px] font-semibold text-ink">{t("expenses.new")}</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label={t("expenses.field.date")} htmlFor="expense-date">
            <Input id="expense-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </Field>
          <Field label={t("expenses.field.paidFrom")} htmlFor="expense-account">
            <Select id="expense-account" value={accountId} onChange={(event) => setAccountId(event.target.value)}>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("expenses.field.category")} htmlFor="expense-category">
            <Select id="expense-category" value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("expenses.field.amount")} htmlFor="expense-amount" hint={t("expenses.hint.amount")}>
            <Input
              id="expense-amount"
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder="0.00"
            />
          </Field>
          <Field label={t("expenses.field.payee")} htmlFor="expense-payee">
            <Input id="expense-payee" value={payee} onChange={(event) => setPayee(event.target.value)} />
          </Field>
          <Field label={t("expenses.field.reference")} htmlFor="expense-reference">
            <Input id="expense-reference" value={reference} onChange={(event) => setReference(event.target.value)} />
          </Field>
          <Field label={t("expenses.field.taxRate")} htmlFor="expense-tax" hint={t("expenses.hint.tax")}>
            <Select id="expense-tax" value={taxRate} onChange={(event) => setTaxRate(event.target.value)}>
              <option value="0">0</option>
              <option value="5">5</option>
              <option value="15">15</option>
            </Select>
          </Field>
          <label className="flex items-end gap-2 pb-2 text-[12.5px] text-ink">
            <input
              type="checkbox"
              checked={recoverable}
              onChange={(event) => setRecoverable(event.target.checked)}
              className="h-4 w-4"
            />
            {t("expenses.field.recoverable")}
          </label>
          <Field label={t("expenses.field.notes")} htmlFor="expense-notes" className="sm:col-span-2">
            <Input id="expense-notes" value={notes} onChange={(event) => setNotes(event.target.value)} />
          </Field>
          <Field label={t("expenses.field.attachment")} htmlFor="expense-file" className="sm:col-span-2">
            <input
              id="expense-file"
              type="file"
              accept="application/pdf,image/png,image/jpeg,image/webp"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              className="block w-full text-[12px] text-ink-2"
            />
          </Field>
        </div>

        <div className="mt-3 flex flex-wrap items-end gap-2 rounded-[10px] border border-dashed border-line p-3">
          <Field label={t("expenses.field.newCategory")} htmlFor="expense-new-category" className="flex-1">
            <Input
              id="expense-new-category"
              value={newCategory}
              onChange={(event) => setNewCategory(event.target.value)}
            />
          </Field>
          <Button size="sm" onClick={() => void addCategory()} disabled={newCategory.trim() === ""}>
            {t("expenses.addCategory")}
          </Button>
        </div>

        {error ? (
          <p className="mt-3 text-[12px] font-medium text-[var(--bad)]" role="alert">
            {error}
          </p>
        ) : null}
        </div>
        {/* The actions stay in view on a phone, where the form scrolls. */}
        <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" onClick={() => void save()} disabled={busy || !categoryId || amount.trim() === ""}>
            {busy ? t("common.saving") : t("common.save")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function TemplateDialog({
  open,
  onClose,
  categories,
  accounts,
  currency,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  categories: Category[];
  accounts: Account[];
  currency: string;
  onSaved: () => void;
}) {
  const business = useActiveBusiness().business;
  const businessId = business?.id;
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? "");
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [frequency, setFrequency] = useState("monthly");
  const [startsOn, setStartsOn] = useState(new Date().toISOString().slice(0, 10));
  const [payee, setPayee] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    if (!businessId) return;
    const amountMinor = minorFromInput(amount, currency);
    if (amountMinor === null) {
      setError(t("expenses.field.amount"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/businesses/${businessId}/expense-templates`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          categoryId,
          accountId,
          amountMinor: String(amountMinor),
          frequency,
          startsOn,
          payee: payee.trim() || undefined,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!response.ok) {
        setError(body.error?.message ?? t("common.error"));
        return;
      }
      toast(t("expenses.recurring.saved"));
      onSaved();
      onClose();
      setAmount("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} label={t("expenses.recurring.new")} width={480}>
      <div className="p-5">
        <h2 className="text-[15px] font-semibold text-ink">{t("expenses.recurring.new")}</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label={t("expenses.field.category")} htmlFor="template-category">
            <Select id="template-category" value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("expenses.field.paidFrom")} htmlFor="template-account">
            <Select id="template-account" value={accountId} onChange={(event) => setAccountId(event.target.value)}>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("expenses.field.amount")} htmlFor="template-amount">
            <Input
              id="template-amount"
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </Field>
          <Field label={t("expenses.recurring.frequency")} htmlFor="template-frequency">
            <Select id="template-frequency" value={frequency} onChange={(event) => setFrequency(event.target.value)}>
              {["daily", "weekly", "monthly", "yearly"].map((value) => (
                <option key={value} value={value}>
                  {t(`expenses.recurring.${value}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("expenses.recurring.startsOn")} htmlFor="template-start">
            <Input id="template-start" type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
          </Field>
          <Field label={t("expenses.field.payee")} htmlFor="template-payee">
            <Input id="template-payee" value={payee} onChange={(event) => setPayee(event.target.value)} />
          </Field>
        </div>
        {error ? (
          <p className="mt-3 text-[12px] font-medium text-[var(--bad)]" role="alert">
            {error}
          </p>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" onClick={() => void save()} disabled={busy || amount.trim() === ""}>
            {busy ? t("common.saving") : t("common.save")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
