"use client";

import { ArrowLeftRight, Landmark, Wallet } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button, Card, Dialog, Field, Input, PageHeader, Select, toast } from "@/components/ui";
import { formatMoney } from "@/domain/money";
import { t } from "@/lib/i18n";
import { useActiveBusiness } from "@/lib/live-business";

type Account = {
  id: string;
  code: string;
  name: string;
  balanceMinor: string;
  balanceLabel: string;
  hasOpeningBalance: boolean;
};

type Statement = {
  account: { id: string; code: string; name: string };
  currency: string;
  closingMinor: string;
  closingLabel: string;
  lines: {
    id: string;
    date: string;
    entryNo: string;
    memo: string;
    debitMinor: string;
    creditMinor: string;
    balanceMinor: string;
  }[];
};

type Transfer = {
  id: string;
  fromAccountId: string;
  toAccountId: string;
  amountMinor: string;
  transferredOn: string;
  reference: string;
};

const MANAGE_ROLES = ["owner", "admin", "manager"];

function minorFromInput(value: string): number | null {
  const cleaned = value.trim().replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{1,3})?$/.test(cleaned)) return null;
  const [whole = "0", fraction = ""] = cleaned.split(".");
  return Number(`${whole}${fraction.padEnd(2, "0").slice(0, 2)}`);
}

export default function AccountsPage() {
  const { business } = useActiveBusiness();
  const businessId = business?.id;
  const currency = business?.currency ?? "AED";
  const role = business?.role ?? "viewer";
  const canManage = MANAGE_ROLES.includes(role);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [loading, setLoading] = useState(true);
  const [transferOpen, setTransferOpen] = useState(false);
  const [opening, setOpening] = useState<Account | null>(null);
  const [statement, setStatement] = useState<Statement | null>(null);

  const load = useCallback(async () => {
    if (!businessId) return;
    setLoading(true);
    try {
      const [accountResponse, transferResponse] = await Promise.all([
        fetch(`/api/businesses/${businessId}/accounts`, { cache: "no-store" }),
        fetch(`/api/businesses/${businessId}/account-transfers`, { cache: "no-store" }),
      ]);
      if (accountResponse.ok) {
        setAccounts(((await accountResponse.json()) as { accounts: Account[] }).accounts ?? []);
      }
      if (transferResponse.ok) {
        setTransfers(((await transferResponse.json()) as { transfers: Transfer[] }).transfers ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [businessId]);

  useEffect(() => {
    void load();
  }, [load]);

  const openStatement = async (account: Account) => {
    if (!businessId) return;
    const response = await fetch(`/api/businesses/${businessId}/accounts/${account.id}/statement`, {
      cache: "no-store",
    });
    if (response.ok) setStatement((await response.json()) as Statement);
  };

  return (
    <div>
      <PageHeader
        eyebrow={t("accounts.eyebrow")}
        title={t("accounts.title")}
        subtitle={t("accounts.subtitle")}
        actions={
          canManage ? (
            <Button variant="primary" icon={ArrowLeftRight} onClick={() => setTransferOpen(true)}>
              {t("accounts.transfer")}
            </Button>
          ) : undefined
        }
      />

      {loading ? (
        <Card className="card-pad text-center text-[13px] text-muted">{t("common.loading")}</Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {accounts.map((account) => (
            <Card key={account.id} className="card-pad flex flex-col justify-between">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="grid h-8 w-8 place-items-center rounded-[9px] border border-line bg-[var(--surface-2)] text-ink-2">
                    {account.code === "1020" ? <Wallet className="h-4 w-4" aria-hidden /> : <Landmark className="h-4 w-4" aria-hidden />}
                  </span>
                  <div>
                    <div className="text-[13px] font-semibold text-ink">{account.name}</div>
                    <div className="text-[11px] text-muted">
                      {account.code}
                      {account.hasOpeningBalance ? ` · ${t("accounts.openingSet")}` : ""}
                    </div>
                  </div>
                </div>
              </div>
              <div className="mt-4">
                <div className="text-[11.5px] text-muted">{t("accounts.balance")}</div>
                <div className="tnum mt-0.5 text-[24px] font-semibold tracking-[-0.02em] text-ink" data-testid="account-balance">
                  {formatMoney(BigInt(account.balanceMinor), currency)}
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void openStatement(account)}>
                  {t("accounts.statement")}
                </Button>
                {canManage && !account.hasOpeningBalance ? (
                  <Button size="sm" variant="ghost" onClick={() => setOpening(account)}>
                    {t("accounts.opening")}
                  </Button>
                ) : null}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Card className="card-pad mt-6">
        <h2 className="text-[14px] font-semibold text-ink">{t("accounts.transfers")}</h2>
        {transfers.length === 0 ? (
          <p className="mt-2 text-[12.5px] text-muted">{t("accounts.noTransfers")}</p>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--line)]">
            {transfers.map((transfer) => {
              const from = accounts.find((account) => account.id === transfer.fromAccountId)?.name ?? "?";
              const to = accounts.find((account) => account.id === transfer.toAccountId)?.name ?? "?";
              return (
                <li key={transfer.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[12.5px]">
                  <span className="text-ink-2">
                    {transfer.transferredOn} · {from} → {to}
                    {transfer.reference ? ` · ${transfer.reference}` : ""}
                  </span>
                  <span className="tnum font-medium text-ink">
                    {formatMoney(BigInt(transfer.amountMinor), currency)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <TransferDialog
        open={transferOpen}
        onClose={() => setTransferOpen(false)}
        accounts={accounts}
        onSaved={() => void load()}
      />
      <OpeningDialog
        account={opening}
        onClose={() => setOpening(null)}
        onSaved={() => void load()}
      />

      <Dialog
        open={statement !== null}
        onClose={() => setStatement(null)}
        label={statement ? t("accounts.statementTitle", { name: statement.account.name }) : t("accounts.statement")}
        width={760}
      >
        {statement ? (
          <div className="max-h-[85vh] overflow-y-auto p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold text-ink">
                  {statement.account.code} {statement.account.name}
                </h2>
                <p className="mt-0.5 text-[12px] text-muted">
                  {t("accounts.closing")}: {statement.closingLabel}
                </p>
              </div>
              <div className="flex gap-2">
                <a
                  className="btn btn-ghost btn-sm"
                  href={businessId ? `/api/businesses/${businessId}/accounts/${statement.account.id}/export` : "#"}
                >
                  {t("accounts.exportPdf")}
                </a>
                <a
                  className="btn btn-ghost btn-sm"
                  href={
                    businessId
                      ? `/api/businesses/${businessId}/accounts/${statement.account.id}/export?format=xlsx`
                      : "#"
                  }
                >
                  {t("accounts.exportXlsx")}
                </a>
              </div>
            </div>
            {statement.lines.length === 0 ? (
              <p className="mt-6 text-[12.5px] text-muted">{t("accounts.emptyLines")}</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[560px] text-[12.5px]">
                  <thead>
                    <tr className="border-b border-line text-[11px] uppercase tracking-[0.05em] text-muted">
                      <th className="px-2 py-2 text-start font-medium">{t("accounts.col.date")}</th>
                      <th className="px-2 py-2 text-start font-medium">{t("accounts.col.memo")}</th>
                      <th className="px-2 py-2 text-end font-medium">{t("accounts.col.in")}</th>
                      <th className="px-2 py-2 text-end font-medium">{t("accounts.col.out")}</th>
                      <th className="px-2 py-2 text-end font-medium">{t("accounts.col.balance")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {statement.lines.map((line) => (
                      <tr key={line.id} className="border-b border-line last:border-0">
                        <td className="whitespace-nowrap px-2 py-2 text-ink-2">{line.date}</td>
                        <td className="px-2 py-2 text-ink-2">
                          {line.memo}
                          <span className="block text-[11px] text-muted">#{line.entryNo}</span>
                        </td>
                        <td className="tnum px-2 py-2 text-end text-ink-2">
                          {line.debitMinor === "0" ? "" : formatMoney(BigInt(line.debitMinor), statement.currency)}
                        </td>
                        <td className="tnum px-2 py-2 text-end text-ink-2">
                          {line.creditMinor === "0" ? "" : formatMoney(BigInt(line.creditMinor), statement.currency)}
                        </td>
                        <td className="tnum px-2 py-2 text-end font-medium text-ink">
                          {formatMoney(BigInt(line.balanceMinor), statement.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

function TransferDialog({
  open,
  onClose,
  accounts,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  accounts: Account[];
  onSaved: () => void;
}) {
  const business = useActiveBusiness().business;
  const businessId = business?.id;
  const [from, setFrom] = useState(accounts[0]?.id ?? "");
  const [to, setTo] = useState(accounts[1]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setFrom(accounts[0]?.id ?? "");
    setTo(accounts[1]?.id ?? "");
    setError("");
  }, [open, accounts]);

  const save = async () => {
    if (!businessId) return;
    const minor = minorFromInput(amount);
    if (minor === null || minor <= 0) {
      setError(t("accounts.amount"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/businesses/${businessId}/account-transfers`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fromAccountId: from,
          toAccountId: to,
          amountMinor: String(minor),
          transferredOn: date,
          reference: reference.trim() || undefined,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!response.ok) {
        setError(body.error?.message ?? t("common.error"));
        return;
      }
      toast(t("accounts.transferSaved"));
      onSaved();
      onClose();
      setAmount("");
      setReference("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} label={t("accounts.transfer")}>
      <div className="p-5">
        <h2 className="text-[15px] font-semibold text-ink">{t("accounts.transfer")}</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label={t("accounts.from")} htmlFor="transfer-from">
            <Select id="transfer-from" value={from} onChange={(event) => setFrom(event.target.value)}>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("accounts.to")} htmlFor="transfer-to">
            <Select id="transfer-to" value={to} onChange={(event) => setTo(event.target.value)}>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("accounts.amount")} htmlFor="transfer-amount">
            <Input
              id="transfer-amount"
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder="0.00"
            />
          </Field>
          <Field label={t("accounts.date")} htmlFor="transfer-date">
            <Input id="transfer-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </Field>
          <Field label={t("accounts.reference")} htmlFor="transfer-reference" className="sm:col-span-2">
            <Input id="transfer-reference" value={reference} onChange={(event) => setReference(event.target.value)} />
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
          <Button variant="primary" onClick={() => void save()} disabled={busy || from === to}>
            {busy ? t("common.saving") : t("common.save")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function OpeningDialog({
  account,
  onClose,
  onSaved,
}: {
  account: Account | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const business = useActiveBusiness().business;
  const businessId = business?.id;
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    if (!businessId || !account) return;
    const minor = minorFromInput(amount);
    if (minor === null || minor <= 0) {
      setError(t("accounts.amount"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/businesses/${businessId}/accounts/${account.id}/opening-balance`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ amountMinor: String(minor), asOfDate: date }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!response.ok) {
        setError(body.error?.message ?? t("common.error"));
        return;
      }
      toast(t("accounts.openingSaved"));
      onSaved();
      onClose();
      setAmount("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={account !== null} onClose={onClose} label={t("accounts.opening")} width={420}>
      <div className="p-5">
        <h2 className="text-[15px] font-semibold text-ink">
          {t("accounts.opening")} · {account?.name ?? ""}
        </h2>
        <div className="mt-3 space-y-3">
          <Field label={t("accounts.amount")} htmlFor="opening-amount">
            <Input
              id="opening-amount"
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder="0.00"
            />
          </Field>
          <Field label={t("accounts.date")} htmlFor="opening-date">
            <Input id="opening-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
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
          <Button variant="primary" onClick={() => void save()} disabled={busy}>
            {busy ? t("common.saving") : t("common.save")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
