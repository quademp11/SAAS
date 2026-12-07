"use client";

/**
 * Import wizard: choose a file, match columns, check every row, commit once.
 *
 * The browser never decides whether a row is valid: each step posts the file to
 * the import endpoint and renders what the server says. Commit is a single
 * transaction, and the done step offers an undo that archives exactly those rows.
 */

import { useRef, useState } from "react";
import { Check, FileSpreadsheet, Loader2, RotateCcw, TriangleAlert, Upload } from "lucide-react";
import { Badge, Button, Card, Field, PageHeader, Select, Sheet, toast } from "@/components/ui";
import { t } from "@/lib/i18n";
import { useActiveBusiness } from "@/lib/live-business";

type Entity = "customers" | "products";

type UploadInfo = {
  headers: string[];
  totalRows: number;
  suggested: Record<string, string>;
  targets: string[];
  required: string[];
  preview: string[][];
};

type Report = {
  totalRows: number;
  validRows: number;
  invalidRows: number;
  errors: { row: number; field: string; message: string }[];
  mapping: Record<string, string>;
};

type CustomField = { key: string; label: string };

function targetLabel(entity: Entity, target: string): string {
  if (target.startsWith("field:")) return t("import.customField", { label: target.slice(6) });
  const map: Record<string, string> = {
    name: entity === "customers" ? "customers.field.name" : "products.field.name",
    phone: "customers.field.phone",
    email: "customers.field.email",
    address: "customers.field.address",
    taxNumber: "customers.field.taxNumber",
    notes: "customers.field.notes",
    creditLimit: "customers.field.creditLimit",
    paymentTermsDays: "customers.field.paymentTermsDays",
    tags: "customers.field.tags",
    sku: "products.field.sku",
    barcode: "products.field.barcode",
    category: "products.field.category",
    unit: "products.field.unit",
    price: "products.field.price",
    cost: "products.field.cost",
    taxRate: "products.field.taxRate",
    trackStock: "products.field.trackStock",
  };
  return map[target] ? t(map[target]!) : target;
}

export default function ImportPage() {
  const { business, loading } = useActiveBusiness();
  const businessId = business?.id ?? null;
  const fileInput = useRef<HTMLInputElement>(null);

  const [entity, setEntity] = useState<Entity>("customers");
  const [file, setFile] = useState<File | null>(null);
  const [upload, setUpload] = useState<UploadInfo | null>(null);
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [report, setReport] = useState<Report | null>(null);
  const [result, setResult] = useState<{ importId: string; createdRows: number } | null>(null);
  const [busy, setBusy] = useState<"upload" | "check" | "commit" | "undo" | null>(null);
  const [error, setError] = useState("");
  const [undoOpen, setUndoOpen] = useState(false);

  const endpoint = businessId ? `/api/businesses/${businessId}/imports` : null;

  const reset = () => {
    setUpload(null);
    setReport(null);
    setResult(null);
    setMapping({});
    setFile(null);
    setError("");
    if (fileInput.current) fileInput.current.value = "";
  };

  const post = async (form: FormData) => {
    if (!endpoint) throw new Error("no business");
    const response = await fetch(endpoint, { method: "POST", body: form });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = (body as { error?: { message?: string } }).error?.message ?? t("common.error");
      throw new Error(message);
    }
    return body as Record<string, unknown>;
  };

  const uploadFile = async (chosen: File, nextEntity: Entity) => {
    setBusy("upload");
    setError("");
    setReport(null);
    setResult(null);
    try {
      const form = new FormData();
      form.set("file", chosen);
      form.set("entity", nextEntity);
      const body = (await post(form)) as unknown as UploadInfo;
      setUpload(body);
      setMapping(body.suggested ?? {});
      if (businessId) {
        const response = await fetch(`/api/businesses/${businessId}/fields`, { cache: "no-store" });
        if (response.ok) {
          const fieldsBody = (await response.json()) as { fields: { entity: string; key: string; label: string }[] };
          setCustomFields(
            (fieldsBody.fields ?? [])
              .filter((field) => field.entity === (nextEntity === "customers" ? "customer" : "product"))
              .map((field) => ({ key: field.key, label: field.label })),
          );
        }
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("common.error"));
    } finally {
      setBusy(null);
    }
  };

  const runCheck = async (commit: boolean) => {
    if (!file) return;
    setBusy(commit ? "commit" : "check");
    setError("");
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("entity", entity);
      form.set("mapping", JSON.stringify(mapping));
      if (commit) form.set("commit", "true");
      const body = await post(form);
      if (commit) {
        setResult(body as unknown as { importId: string; createdRows: number });
      } else {
        setReport((body as { report: Report }).report);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("common.error"));
    } finally {
      setBusy(null);
    }
  };

  const undo = async () => {
    if (!result || !businessId) return;
    setBusy("undo");
    try {
      const response = await fetch(`/api/businesses/${businessId}/imports/${result.importId}/undo`, { method: "POST" });
      const body = (await response.json().catch(() => ({}))) as { archived?: number; error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? t("common.error"));
      toast(t("import.undone", { count: body.archived ?? result.createdRows }));
      setUndoOpen(false);
      reset();
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : t("common.error"));
    } finally {
      setBusy(null);
    }
  };

  const step = result ? 4 : report ? 3 : upload ? 2 : 1;

  return (
    <>
      <PageHeader eyebrow={t("import.eyebrow")} title={t("import.title")} subtitle={t("import.subtitle")} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {[
          { number: 1, label: t("import.step.upload") },
          { number: 2, label: t("import.step.map") },
          { number: 3, label: t("import.step.review") },
          { number: 4, label: t("import.step.done") },
        ].map((item) => (
          <span
            key={item.number}
            className="flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[11.5px]"
            data-active={step === item.number}
            style={{
              background: step >= item.number ? "var(--surface-2)" : "transparent",
              color: step >= item.number ? "var(--ink)" : "var(--muted)",
            }}
          >
            <span className="grid h-4 w-4 place-items-center rounded-full border border-line text-[10px]">{item.number}</span>
            {item.label}
          </span>
        ))}
      </div>

      {error ? (
        <div className="mb-4 flex items-start gap-2 rounded-[10px] border border-[var(--bad)] bg-[color-mix(in_oklab,var(--bad)_9%,var(--surface))] px-3 py-2.5 text-[12.5px] text-ink" role="alert">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 text-[var(--bad)]" aria-hidden />
          {error}
        </div>
      ) : null}

      {!result && !business ? (
        // Without a business there is nowhere to send the file; show a status
        // instead of an input that would fail with "no business".
        <Card className="mb-4">
          <p className="flex items-center gap-2 text-[12.5px] text-muted" role="status">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            {loading ? t("common.loading") : t("import.needBusiness")}
          </p>
        </Card>
      ) : null}

      {!result && business ? (
        <Card className="mb-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("import.entity")} htmlFor="import-entity">
              <Select
                id="import-entity"
                value={entity}
                disabled={Boolean(upload)}
                onChange={(event) => {
                  const next = event.target.value as Entity;
                  setEntity(next);
                  if (file) void uploadFile(file, next);
                }}
              >
                <option value="customers">{t("import.entity.customers")}</option>
                <option value="products">{t("import.entity.products")}</option>
              </Select>
            </Field>
            <Field label={t("import.file")} hint={t("import.fileHint")} htmlFor="import-file">
              <input
                id="import-file"
                ref={fileInput}
                type="file"
                accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="input"
                disabled={!businessId}
                onChange={(event) => {
                  const chosen = event.target.files?.[0] ?? null;
                  setFile(chosen);
                  if (chosen) void uploadFile(chosen, entity);
                }}
              />
            </Field>
          </div>
          {upload ? (
            <p className="mt-3 flex items-center gap-1.5 text-[12px] text-muted">
              <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden />
              {file?.name} · {t("import.rows", { count: upload.totalRows })}
            </p>
          ) : null}
        </Card>
      ) : null}

      {upload && !result ? (
        <Card className="mb-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-ink">{t("import.step.map")}</h2>
              <p className="mt-0.5 text-[12px] text-muted">{t("import.needMapping")}</p>
            </div>
            <Button size="sm" onClick={() => reset()}>
              {t("import.another")}
            </Button>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[...upload.targets, ...customFields.map((field) => `field:${field.key}`)].map((target) => (
              <Field
                key={target}
                label={targetLabel(entity, target)}
                htmlFor={`map-${target}`}
                className={upload.required.includes(target) ? undefined : "opacity-90"}
              >
                <Select
                  id={`map-${target}`}
                  value={mapping[target] ?? ""}
                  onChange={(event) => {
                    const next = { ...mapping };
                    if (event.target.value) next[target] = event.target.value;
                    else delete next[target];
                    setMapping(next);
                    setReport(null);
                  }}
                >
                  <option value="">{t("import.ignore")}</option>
                  {upload.headers.map((header) => (
                    <option key={header} value={header}>
                      {header}
                    </option>
                  ))}
                </Select>
              </Field>
            ))}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={() => void runCheck(false)} disabled={busy !== null}>
              {busy === "check" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Check aria-hidden />}
              {busy === "check" ? t("import.checking") : t("import.check")}
            </Button>
            {report ? (
              <Button onClick={() => void runCheck(true)} disabled={busy !== null || report.invalidRows > 0}>
                <Upload aria-hidden /> {t("import.commit", { count: report.validRows })}
              </Button>
            ) : null}
          </div>

          <div className="mt-5">
            <div className="mb-1.5 text-[12px] font-semibold text-ink">{t("import.preview")}</div>
            <div className="table-wrap">
              <table className="table" aria-label={t("import.preview")}>
                <thead>
                  <tr>
                    {upload.headers.map((header) => (
                      <th key={header} scope="col">
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {upload.preview.map((row, index) => (
                    <tr key={index}>
                      {upload.headers.map((header, position) => (
                        <td key={header}>{row[position] ?? ""}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </Card>
      ) : null}

      {report ? (
        <Card className="mb-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="good">{t("import.valid", { count: report.validRows })}</Badge>
            {report.invalidRows > 0 ? (
              <Badge tone="bad">{t("import.invalid", { count: report.invalidRows })}</Badge>
            ) : null}
            <span className="text-[12px] text-muted">{t("import.rows", { count: report.totalRows })}</span>
          </div>

          {report.errors.length > 0 ? (
            <div className="mt-3 max-h-72 overflow-y-auto">
              <table className="table" aria-label={t("import.invalid", { count: report.invalidRows })}>
                <thead>
                  <tr>
                    <th scope="col">{t("import.row")}</th>
                    <th scope="col">{t("import.field")}</th>
                    <th scope="col">{t("common.error")}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.errors.map((rowError, index) => (
                    <tr key={`${rowError.row}-${rowError.field}-${index}`}>
                      <td className="tabular-nums">{rowError.row}</td>
                      <td>{targetLabel(entity, rowError.field)}</td>
                      <td>{rowError.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-3 text-[12.5px] text-ink-2">{t("import.valid", { count: report.validRows })}</p>
          )}
        </Card>
      ) : null}

      {result ? (
        <Card>
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-soft-ink)]">
              <Check className="h-5 w-5" aria-hidden />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold text-ink">
                {t("import.done.title", { count: result.createdRows })}
              </h2>
              <p className="mt-1 max-w-[60ch] text-[12.5px] text-muted">{t("import.done.body")}</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <a className="btn btn-primary btn-sm" href={entity === "customers" ? "/customers" : "/products"}>
                  {t("import.viewList")}
                </a>
                <Button size="sm" onClick={() => reset()}>
                  {t("import.another")}
                </Button>
                <Button size="sm" variant="danger" onClick={() => setUndoOpen(true)}>
                  <RotateCcw aria-hidden /> {t("import.undo")}
                </Button>
              </div>
            </div>
          </div>
        </Card>
      ) : null}

      <Sheet
        open={undoOpen}
        onClose={() => setUndoOpen(false)}
        title={t("import.undo")}
        description={t("import.done.body")}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setUndoOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button variant="danger" onClick={() => void undo()} disabled={busy === "undo"}>
              {busy === "undo" ? t("common.saving") : t("import.undo")}
            </Button>
          </div>
        }
      >
        <p className="text-[12.5px] text-ink-2">{t("import.done.title", { count: result?.createdRows ?? 0 })}</p>
      </Sheet>
    </>
  );
}
