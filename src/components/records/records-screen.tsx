"use client";

/**
 * One screen for customers, products and suppliers.
 *
 * The three lists behave the same way: server pagination and sorting, a text
 * filter, archive status, saved views, bulk archive/restore and CSV/Excel export.
 * Only the columns and the form fields differ, so they are configuration rather
 * than three drifting copies. Every write goes through the API (permissions,
 * tenant scope and audit live there); this file never talks to the database.
 */

import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  Building2,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Package,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Segmented,
  Select,
  Sheet,
  Switch,
  toast,
} from "@/components/ui";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useActiveBusiness } from "@/lib/live-business";

export type RecordKind = "customers" | "products" | "suppliers";
export type RecordRow = Record<string, unknown>;

export type RecordColumn = {
  key: string;
  label: string;
  sort?: string;
  numeric?: boolean;
  money?: boolean;
  hideBelow?: "sm" | "md" | "lg";
  render?: (row: RecordRow) => ReactNode;
};

export type RecordField = {
  key: string;
  apiKey?: string;
  label: string;
  kind: "text" | "email" | "tel" | "textarea" | "money" | "integer" | "select" | "switch" | "tags";
  required?: boolean;
  placeholder?: string;
  hint?: string;
  options?: { value: string; label: string }[];
  full?: boolean;
};

export type RecordsScreenProps = {
  kind: RecordKind;
  title: string;
  eyebrow: string;
  subtitle: string;
  searchPlaceholder: string;
  emptyTitle: string;
  emptyBody: string;
  columns: RecordColumn[];
  fields: RecordField[];
  canWrite: boolean;
  canExport: boolean;
  canManageFields: boolean;
  customFieldEntity: "customer" | "product" | null;
  dynamicOptions?: boolean;
  detailHref?: (id: string) => string;
};

type Catalog = {
  categories: { id: string; name: string }[];
  units: { id: string; name: string; symbol: string }[];
  tags: { id: string; name: string }[];
  taxRates: { id: string; name: string; rateBp: number }[];
};

type FieldDefinition = {
  id: string;
  entity: "customer" | "product" | "invoice";
  key: string;
  label: string;
  kind: "text" | "number" | "date" | "select" | "checkbox";
  options: string[];
};

type ListParams = {
  page: number;
  pageSize: number;
  sort: string;
  dir: "asc" | "desc";
  q: string;
  archived: "active" | "archived" | "all";
  tag: string;
  categoryId: string;
};

const EMPTY_CATALOG: Catalog = { categories: [], units: [], tags: [], taxRates: [] };

function formatMoney(minor: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(minor / 100);
  } catch {
    return `${currency} ${(minor / 100).toFixed(2)}`;
  }
}

function textOf(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function numberRows(row: RecordRow, key: string): number {
  const value = Number(row[key]);
  return Number.isFinite(value) ? value : 0;
}

function errorMessage(body: unknown, fallback: string): string {
  if (typeof body === "object" && body !== null && "error" in body) {
    const error = (body as { error?: { message?: string } }).error;
    if (error?.message) return error.message;
  }
  return fallback;
}

export function RecordsScreen(props: RecordsScreenProps) {
  const {
    kind,
    title,
    eyebrow,
    subtitle,
    searchPlaceholder,
    emptyTitle,
    emptyBody,
    columns,
    fields,
    canWrite,
    canExport,
    canManageFields,
    customFieldEntity,
    dynamicOptions,
    detailHref,
  } = props;

  const { business } = useActiveBusiness();
  const businessId = business?.id ?? null;
  const base = businessId ? `/api/businesses/${businessId}/${kind}` : null;

  const [params, setParams] = useState<ListParams>({
    page: 1,
    pageSize: 25,
    sort: "name",
    dir: "asc",
    q: "",
    archived: "active",
    tag: "",
    categoryId: "",
  });
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<RecordRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const [catalog, setCatalog] = useState<Catalog>(EMPTY_CATALOG);
  const [definitions, setDefinitions] = useState<FieldDefinition[]>([]);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const [values, setValues] = useState<Record<string, string | boolean | string[]>>({});
  const [custom, setCustom] = useState<Record<string, string | boolean>>({});
  const [variants, setVariants] = useState<{ name: string; sku: string; price: string }[]>([]);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [duplicates, setDuplicates] = useState<{ id: string; name: string; phone: string; email: string }[]>([]);

  const [views, setViews] = useState<{ id: string; name: string; query: Record<string, string> }[]>([]);
  const [activeView, setActiveView] = useState("");
  const [viewDialog, setViewDialog] = useState(false);
  const [viewName, setViewName] = useState("");

  const [inline, setInline] = useState<{ field: RecordField; name: string } | null>(null);
  const [fieldsDialog, setFieldsDialog] = useState(false);
  const [newField, setNewField] = useState({ label: "", kind: "text", options: "" });

  const searchTimer = useRef<number | null>(null);

  /* -------------------------------------------------------------- loading */

  useEffect(() => {
    if (!businessId) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`/api/businesses/${businessId}/catalog`, { cache: "no-store" });
        if (response.ok && !cancelled) {
          const body = (await response.json()) as Catalog;
          setCatalog({
            categories: body.categories ?? [],
            units: body.units ?? [],
            tags: body.tags ?? [],
            taxRates: body.taxRates ?? [],
          });
        }
        if (customFieldEntity) {
          const fieldResponse = await fetch(`/api/businesses/${businessId}/fields`, { cache: "no-store" });
          if (fieldResponse.ok && !cancelled) {
            const body = (await fieldResponse.json()) as { fields: FieldDefinition[] };
            setDefinitions((body.fields ?? []).filter((field) => field.entity === customFieldEntity));
          }
        }
      } catch {
        /* dropdowns stay empty; the form still works for free-text values */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [businessId, customFieldEntity]);

  const loadViews = useCallback(async () => {
    if (!businessId) return;
    try {
      const response = await fetch(`/api/businesses/${businessId}/views?screen=${kind}`, { cache: "no-store" });
      if (!response.ok) return;
      const body = (await response.json()) as { views: { id: string; name: string; query: Record<string, string> }[] };
      setViews(body.views ?? []);
    } catch {
      /* views are a convenience */
    }
  }, [businessId, kind]);

  useEffect(() => {
    void loadViews();
  }, [loadViews]);

  const load = useCallback(async () => {
    if (!base) return;
    setLoading(true);
    setListError("");
    const query = new URLSearchParams({
      page: String(params.page),
      pageSize: String(params.pageSize),
      sort: params.sort,
      dir: params.dir,
      archived: params.archived,
    });
    if (params.q) query.set("q", params.q);
    if (params.tag) query.set("tag", params.tag);
    if (params.categoryId) query.set("categoryId", params.categoryId);
    try {
      const response = await fetch(`${base}?${query.toString()}`, { cache: "no-store" });
      const body = (await response.json().catch(() => ({}))) as {
        rows?: RecordRow[];
        total?: number;
        error?: { message?: string };
      };
      if (!response.ok) {
        setListError(errorMessage(body, t("common.error")));
        setRows([]);
        setTotal(0);
        return;
      }
      setRows(body.rows ?? []);
      setTotal(body.total ?? 0);
      setSelected(new Set());
    } catch {
      setListError(t("common.error"));
    } finally {
      setLoading(false);
    }
  }, [base, params]);

  useEffect(() => {
    void load();
  }, [load]);

  // The header's quick-add dialog says when a row was created elsewhere.
  useEffect(() => {
    const onAdded = (event: Event) => {
      if ((event as CustomEvent<string>).detail === kind) void load();
    };
    window.addEventListener("app:record-added", onAdded);
    return () => window.removeEventListener("app:record-added", onAdded);
  }, [kind, load]);

  useEffect(() => {
    if (searchTimer.current) window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => {
      setParams((current) => (current.q === search ? current : { ...current, q: search, page: 1 }));
    }, 280);
    return () => {
      if (searchTimer.current) window.clearTimeout(searchTimer.current);
    };
  }, [search]);

  const update = (patch: Partial<ListParams>) => setParams((current) => ({ ...current, ...patch, page: patch.page ?? 1 }));

  /* ---------------------------------------------------------------- form */

  const emptyValues = (): Record<string, string | boolean | string[]> => {
    const next: Record<string, string | boolean | string[]> = {};
    for (const field of fields) {
      next[field.key] = field.kind === "switch" ? false : field.kind === "tags" ? [] : "";
    }
    return next;
  };

  const openCreate = () => {
    setEditing(null);
    setValues(emptyValues());
    setCustom({});
    setVariants([]);
    setDuplicates([]);
    setFormError("");
    setSheetOpen(true);
  };

  const openEdit = (row: RecordRow) => {
    const next: Record<string, string | boolean | string[]> = {};
    for (const field of fields) {
      const apiKey = field.apiKey ?? field.key;
      const raw = row[apiKey];
      if (field.kind === "money") next[field.key] = raw === undefined ? "" : (numberRows(row, apiKey) / 100).toFixed(2);
      else if (field.kind === "switch") next[field.key] = Boolean(raw);
      else if (field.kind === "tags") next[field.key] = Array.isArray(raw) ? (raw as string[]) : [];
      else if (field.kind === "select") next[field.key] = textOf(raw);
      else next[field.key] = textOf(raw);
    }
    setEditing(row);
    setValues(next);
    const customValues: Record<string, string | boolean> = {};
    const bag = row.customFields;
    if (typeof bag === "object" && bag !== null) {
      for (const [key, value] of Object.entries(bag as Record<string, unknown>)) {
        customValues[key] = typeof value === "boolean" ? value : textOf(value);
      }
    }
    setCustom(customValues);
    const existingVariants = Array.isArray(row.variants) ? (row.variants as { name?: string; sku?: string; priceMinor?: number }[]) : [];
    setVariants(
      existingVariants.map((variant) => ({
        name: textOf(variant.name),
        sku: textOf(variant.sku),
        price: variant.priceMinor === undefined ? "" : (Number(variant.priceMinor) / 100).toFixed(2),
      })),
    );
    setDuplicates([]);
    setFormError("");
    setSheetOpen(true);
  };

  const checkDuplicates = async () => {
    if (kind !== "customers" || !businessId) return;
    const phone = textOf(values.phone).trim();
    const email = textOf(values.email).trim();
    if (!phone && !email) return;
    const query = new URLSearchParams();
    if (phone) query.set("phone", phone);
    if (email) query.set("email", email);
    if (editing) query.set("excludeId", textOf(editing.id));
    try {
      const response = await fetch(`/api/businesses/${businessId}/customers/duplicates?${query.toString()}`, {
        cache: "no-store",
      });
      if (!response.ok) return;
      const body = (await response.json()) as { duplicates: { id: string; name: string; phone: string; email: string }[] };
      setDuplicates(body.duplicates ?? []);
    } catch {
      /* a duplicate check that fails must not block saving */
    }
  };

  const submit = async () => {
    if (!base) return;
    setSaving(true);
    setFormError("");
    const payload: Record<string, unknown> = {};
    for (const field of fields) {
      const apiKey = field.apiKey ?? field.key;
      const value = values[field.key];
      if (field.kind === "money") {
        const major = Number(textOf(value) || 0);
        if (!Number.isFinite(major) || major < 0) {
          setFormError(`${field.label} must be a positive number`);
          setSaving(false);
          return;
        }
        payload[apiKey] = Math.round(major * 100);
      } else if (field.kind === "integer") {
        payload[apiKey] = Number(textOf(value) || 0);
      } else if (field.kind === "switch") {
        payload[apiKey] = Boolean(value);
      } else if (field.kind === "select") {
        payload[apiKey] = textOf(value) === "" ? null : textOf(value);
      } else if (field.kind === "tags") {
        payload[apiKey] = Array.isArray(value) ? value : [];
      } else {
        payload[apiKey] = textOf(value);
      }
    }
    const cleanedCustom: Record<string, string | boolean> = {};
    for (const [key, value] of Object.entries(custom)) {
      if (value !== "" && value !== undefined && value !== null) cleanedCustom[key] = value;
    }
    if (customFieldEntity) payload.customFields = cleanedCustom;
    if (kind === "products") {
      payload.variants = variants
        .filter((variant) => variant.name.trim() !== "")
        .map((variant) => ({
          name: variant.name.trim(),
          ...(variant.sku.trim() ? { sku: variant.sku.trim() } : {}),
          ...(variant.price.trim() ? { priceMinor: Math.round(Number(variant.price) * 100) } : {}),
        }));
    }

    try {
      const response = await fetch(editing ? `${base}/${textOf(editing.id)}` : base, {
        method: editing ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setFormError(errorMessage(body, t("common.error")));
        return;
      }
      setSheetOpen(false);
      toast(t("common.saved"));
      await load();
    } catch {
      setFormError(t("common.error"));
    } finally {
      setSaving(false);
    }
  };

  const archive = async (row: RecordRow) => {
    if (!base) return;
    try {
      const response = await fetch(`${base}/${textOf(row.id)}`, { method: "DELETE" });
      if (!response.ok) {
        toast(errorMessage(await response.json().catch(() => ({})), t("common.error")));
        return;
      }
      const name = textOf(row.name);
      toast(t("common.archivedToast", { name }), {
        actionLabel: t("common.undo"),
        onAction: async () => {
          await fetch(`${base}/bulk`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ ids: [textOf(row.id)], action: "restore" }),
          });
          await load();
        },
      });
      await load();
    } catch {
      toast(t("common.error"));
    }
  };

  const restore = async (row: RecordRow) => {
    if (!base) return;
    await fetch(`${base}/bulk`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids: [textOf(row.id)], action: "restore" }),
    });
    toast(t("common.restoredToast", { name: textOf(row.name) }));
    await load();
  };

  const bulk = async (action: "archive" | "restore") => {
    if (!base || selected.size === 0) return;
    const response = await fetch(`${base}/bulk`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids: [...selected], action }),
    });
    if (!response.ok) {
      toast(errorMessage(await response.json().catch(() => ({})), t("common.error")));
      return;
    }
    toast(t("common.saved"));
    await load();
  };

  const createInline = async () => {
    if (!inline || !businessId) return;
    const kindName = inline.field.key === "category" ? "categories" : "units";
    const response = await fetch(`/api/businesses/${businessId}/catalog`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: kindName, name: inline.name }),
    });
    const body = (await response.json().catch(() => ({}))) as { item?: { id: string; name: string; symbol?: string } };
    if (!response.ok || !body.item) {
      toast(errorMessage(body, t("common.error")));
      return;
    }
    const item = body.item;
    setCatalog((current) =>
      kindName === "categories"
        ? { ...current, categories: [...current.categories, { id: item.id, name: item.name }] }
        : { ...current, units: [...current.units, { id: item.id, name: item.name, symbol: item.symbol ?? "" }] },
    );
    setValues((current) => ({
      ...current,
      [inline.field.key]: inline.field.key === "category" ? item.id : item.name,
    }));
    setInline(null);
  };

  const saveView = async () => {
    if (!businessId || viewName.trim() === "") return;
    const query: Record<string, string> = {
      sort: params.sort,
      dir: params.dir,
      archived: params.archived,
    };
    if (params.q) query.q = params.q;
    if (params.tag) query.tag = params.tag;
    if (params.categoryId) query.categoryId = params.categoryId;
    const response = await fetch(`/api/businesses/${businessId}/views`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ screen: kind, name: viewName, query }),
    });
    if (!response.ok) {
      toast(errorMessage(await response.json().catch(() => ({})), t("common.error")));
      return;
    }
    setViewDialog(false);
    setViewName("");
    await loadViews();
    toast(t("common.saved"));
  };

  const applyView = (id: string) => {
    setActiveView(id);
    const view = views.find((entry) => entry.id === id);
    if (!view) return;
    setSearch(view.query.q ?? "");
    setParams({
      page: 1,
      pageSize: params.pageSize,
      sort: view.query.sort ?? "name",
      dir: view.query.dir === "desc" ? "desc" : "asc",
      q: view.query.q ?? "",
      archived:
        view.query.archived === "archived" ? "archived" : view.query.archived === "all" ? "all" : "active",
      tag: view.query.tag ?? "",
      categoryId: view.query.categoryId ?? "",
    });
  };

  const deleteView = async () => {
    if (!businessId || !activeView) return;
    await fetch(`/api/businesses/${businessId}/views/${activeView}`, { method: "DELETE" });
    setActiveView("");
    await loadViews();
  };

  const addField = async () => {
    if (!businessId || !customFieldEntity) return;
    const response = await fetch(`/api/businesses/${businessId}/fields`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        entity: customFieldEntity,
        label: newField.label,
        kind: newField.kind,
        options: newField.options
          .split(",")
          .map((option) => option.trim())
          .filter(Boolean),
      }),
    });
    const body = (await response.json().catch(() => ({}))) as { field?: FieldDefinition };
    if (!response.ok || !body.field) {
      toast(errorMessage(body, t("common.error")));
      return;
    }
    setDefinitions((current) => [...current.filter((field) => field.key !== body.field!.key), body.field!]);
    setNewField({ label: "", kind: "text", options: "" });
    toast(t("common.saved"));
  };

  /* -------------------------------------------------------------- render */

  const exportHref = (format: "csv" | "xlsx") => {
    if (!businessId) return "#";
    const query = new URLSearchParams({ entity: kind, format, archived: params.archived });
    if (params.q) query.set("q", params.q);
    if (params.tag) query.set("tag", params.tag);
    if (params.categoryId) query.set("categoryId", params.categoryId);
    query.set("sort", params.sort);
    query.set("dir", params.dir);
    return `/api/businesses/${businessId}/export?${query.toString()}`;
  };

  const from = total === 0 ? 0 : (params.page - 1) * params.pageSize + 1;
  const to = Math.min(total, params.page * params.pageSize);
  const pages = Math.max(1, Math.ceil(total / params.pageSize));
  const allOnPageSelected = rows.length > 0 && rows.every((row) => selected.has(textOf(row.id)));
  const filtered = Boolean(params.q || params.tag || params.categoryId);
  const currency = business?.currency ?? "AED";

  const money = (value: unknown) => formatMoney(Number(value) || 0, currency);

  const fieldSelectOptions = (field: RecordField) => {
    if (!dynamicOptions) return field.options ?? [];
    if (field.key === "category") return catalog.categories.map((item) => ({ value: item.id, label: item.name }));
    if (field.key === "unit") return catalog.units.map((item) => ({ value: item.name, label: item.name }));
    if (field.key === "taxRate")
      return catalog.taxRates.map((item) => ({
        value: item.id,
        label: `${item.name} · ${(item.rateBp / 100).toFixed(item.rateBp % 100 === 0 ? 0 : 2)}%`,
      }));
    return field.options ?? [];
  };

  const toggleTag = (field: RecordField, tag: string) => {
    const current = Array.isArray(values[field.key]) ? (values[field.key] as string[]) : [];
    setValues((state) => ({
      ...state,
      [field.key]: current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag],
    }));
  };

  const addTag = (field: RecordField, tag: string) => {
    const cleaned = tag.trim();
    if (!cleaned) return;
    const current = Array.isArray(values[field.key]) ? (values[field.key] as string[]) : [];
    if (current.some((item) => item.toLowerCase() === cleaned.toLowerCase())) return;
    setValues((state) => ({ ...state, [field.key]: [...current, cleaned] }));
    setCatalog((state) =>
      state.tags.some((item) => item.name.toLowerCase() === cleaned.toLowerCase())
        ? state
        : { ...state, tags: [...state.tags, { id: `new-${cleaned}`, name: cleaned }] },
    );
  };

  return (
    <>
      <PageHeader
        eyebrow={eyebrow}
        title={title}
        subtitle={subtitle}
        actions={
          <>
            {canExport ? (
              <>
                <a className="btn btn-secondary btn-sm" href={exportHref("csv")} download>
                  <Download aria-hidden /> {t("list.exportCsv")}
                </a>
                <a className="btn btn-secondary btn-sm hidden sm:inline-flex" href={exportHref("xlsx")} download>
                  <Download aria-hidden /> {t("list.exportExcel")}
                </a>
              </>
            ) : null}
            {canWrite ? (
              <Button variant="primary" size="sm" onClick={openCreate}>
                <Plus aria-hidden /> {t(`${kind}.new`)}
              </Button>
            ) : null}
          </>
        }
      />

      <Card pad={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={searchPlaceholder}
              aria-label={t("common.search")}
              className="ps-8"
            />
          </div>

          <Segmented
            size="sm"
            value={params.archived}
            onChange={(next) => update({ archived: next as ListParams["archived"] })}
            options={[
              { value: "active", label: t("common.active") },
              { value: "archived", label: t("common.archived") },
              { value: "all", label: t("common.all") },
            ]}
          />

          {kind === "products" ? (
            <Select
              value={params.categoryId}
              onChange={(event) => update({ categoryId: event.target.value })}
              aria-label={t("list.filterCategory")}
              className="w-auto min-w-[130px]"
            >
              <option value="">{t("list.filterCategory")}: {t("common.all")}</option>
              {catalog.categories.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
          ) : null}

          {catalog.tags.length > 0 ? (
            <Select
              value={params.tag}
              onChange={(event) => update({ tag: event.target.value })}
              aria-label={t("list.filterTag")}
              className="w-auto min-w-[120px]"
            >
              <option value="">{t("list.filterTag")}: {t("common.all")}</option>
              {catalog.tags.map((tag) => (
                <option key={tag.id} value={tag.name}>
                  {tag.name}
                </option>
              ))}
            </Select>
          ) : null}

          <div className="flex items-center gap-1">
            <Select
              value={activeView}
              onChange={(event) => applyView(event.target.value)}
              aria-label={t("list.savedViews")}
              className="w-auto min-w-[130px]"
            >
              <option value="">{t("list.savedViews")}</option>
              {views.map((view) => (
                <option key={view.id} value={view.id}>
                  {view.name}
                </option>
              ))}
            </Select>
            <button className="icon-btn h-8 w-8" aria-label={t("list.saveView")} onClick={() => setViewDialog(true)}>
              <Bookmark className="h-3.5 w-3.5" />
            </button>
            {activeView ? (
              <button className="icon-btn h-8 w-8" aria-label={t("list.deleteView", { name: "view" })} onClick={deleteView}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          {canManageFields && customFieldEntity ? (
            <button className="icon-btn h-8 w-8" aria-label={t("fields.manage")} onClick={() => setFieldsDialog(true)}>
              <Settings2 className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>

        {selected.size > 0 ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-[var(--surface-2)] px-3 py-2">
            <span className="text-[12px] font-medium text-ink">{t("list.bulkSelected", { count: selected.size })}</span>
            <Button size="sm" onClick={() => bulk("archive")}>
              {t("list.bulkArchive")}
            </Button>
            <Button size="sm" onClick={() => bulk("restore")}>
              {t("list.bulkRestore")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
              {t("list.bulkClear")}
            </Button>
          </div>
        ) : null}

        {listError ? (
          <div className="border-b border-line px-4 py-3 text-[12.5px] text-[var(--bad)]" role="alert">
            {listError}{" "}
            <button className="underline" onClick={() => void load()}>
              {t("common.retry")}
            </button>
          </div>
        ) : null}

        {loading && rows.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-16 text-[12.5px] text-muted" role="status">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {t("common.loading")}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={kind === "customers" ? Users : kind === "products" ? Package : Building2}
            title={filtered ? t("list.emptyFiltered") : emptyTitle}
            body={filtered ? t("list.emptyFiltered") : emptyBody}
            action={
              canWrite && !filtered ? (
                <Button variant="primary" size="sm" onClick={openCreate}>
                  <Plus aria-hidden /> {t(`${kind}.new`)}
                </Button>
              ) : null
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table" aria-label={title}>
              <thead>
                <tr>
                  <th scope="col" className="w-9">
                    <input
                      type="checkbox"
                      aria-label={t("list.selectAll")}
                      checked={allOnPageSelected}
                      onChange={(event) =>
                        setSelected(event.target.checked ? new Set(rows.map((row) => textOf(row.id))) : new Set())
                      }
                    />
                  </th>
                  {columns.map((column) => (
                    <th
                      key={column.key}
                      scope="col"
                      className={cn(
                        column.numeric && "text-end",
                        column.hideBelow === "md" && "hidden md:table-cell",
                        column.hideBelow === "lg" && "hidden lg:table-cell",
                      )}
                      aria-sort={
                        column.sort && params.sort === column.sort
                          ? params.dir === "asc"
                            ? "ascending"
                            : "descending"
                          : undefined
                      }
                    >
                      {column.sort ? (
                        <button
                          className="inline-flex items-center gap-1"
                          onClick={() =>
                            update({
                              sort: column.sort!,
                              dir: params.sort === column.sort && params.dir === "asc" ? "desc" : "asc",
                            })
                          }
                        >
                          {column.label}
                          {params.sort === column.sort ? (
                            params.dir === "asc" ? (
                              <ArrowUp className="h-3 w-3" aria-hidden />
                            ) : (
                              <ArrowDown className="h-3 w-3" aria-hidden />
                            )
                          ) : null}
                        </button>
                      ) : (
                        column.label
                      )}
                    </th>
                  ))}
                  <th scope="col" className="w-24 text-end">
                    {canWrite ? <span className="sr-only">{t("list.rowActions", { name: "" })}</span> : null}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const id = textOf(row.id);
                  const name = textOf(row.name);
                  const archived = Boolean(row.archivedAt);
                  return (
                    <tr key={id} className={archived ? "opacity-70" : undefined}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={t("list.selectRow", { name })}
                          checked={selected.has(id)}
                          onChange={(event) => {
                            const next = new Set(selected);
                            if (event.target.checked) next.add(id);
                            else next.delete(id);
                            setSelected(next);
                          }}
                        />
                      </td>
                      {columns.map((column, index) => {
                        const content = column.render
                          ? column.render(row)
                          : column.money
                            ? money(row[column.key])
                            : textOf(row[column.key]);
                        return (
                          <td
                            key={column.key}
                            className={cn(
                              column.numeric && "text-end tabular-nums",
                              column.hideBelow === "md" && "hidden md:table-cell",
                              column.hideBelow === "lg" && "hidden lg:table-cell",
                              index === 0 && "font-medium text-ink",
                            )}
                          >
                            {index === 0 && detailHref && !column.render ? (
                              <Link className="hover:underline" href={detailHref(id)}>
                                {content || "—"}
                              </Link>
                            ) : (
                              content || "—"
                            )}
                            {index === 0 && archived ? (
                              <Badge tone="neutral" className="ms-2">
                                {t("common.archived")}
                              </Badge>
                            ) : null}
                          </td>
                        );
                      })}
                      <td className="text-end">
                        <div className="flex items-center justify-end gap-1">
                          {canWrite ? (
                            <>
                              <button className="icon-btn h-7 w-7" aria-label={`${t("common.edit")} ${name}`} onClick={() => openEdit(row)}>
                                <Settings2 className="h-3.5 w-3.5" />
                              </button>
                              {archived ? (
                                <button className="icon-btn h-7 w-7" aria-label={`${t("common.restore")} ${name}`} onClick={() => void restore(row)}>
                                  <RotateCcw className="h-3.5 w-3.5" />
                                </button>
                              ) : (
                                <button className="icon-btn h-7 w-7" aria-label={`${t("common.archive")} ${name}`} onClick={() => void archive(row)}>
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2.5">
          <span className="text-[11.5px] text-muted">
            {t("common.showing", { from, to, total })}
          </span>
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" disabled={params.page <= 1} onClick={() => update({ page: params.page - 1 })}>
              <ChevronLeft aria-hidden /> {t("common.previous")}
            </Button>
            <span className="px-1 text-[11.5px] tabular-nums text-muted">
              {params.page} / {pages}
            </span>
            <Button
              size="sm"
              variant="ghost"
              disabled={params.page >= pages}
              onClick={() => update({ page: params.page + 1 })}
            >
              {t("common.next")} <ChevronRight aria-hidden />
            </Button>
          </div>
        </div>
      </Card>

      {/* ------------------------------------------------------------ form */}
      <Sheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={editing ? t(`${kind}.edit`) : t(`${kind}.new`)}
        description={subtitle}
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" onClick={() => setSheetOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" onClick={() => void submit()} disabled={saving}>
              {saving ? t("common.saving") : t("common.save")}
            </Button>
          </div>
        }
      >
        <form
          className="grid grid-cols-1 gap-4 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {duplicates.length > 0 ? (
            <div className="rounded-[10px] border border-[var(--warn)] bg-[color-mix(in_oklab,var(--warn)_10%,var(--surface))] px-3 py-2.5 text-[12px] text-ink sm:col-span-2" role="status">
              <div className="font-semibold">{t("customers.duplicate")}</div>
              <div className="mt-0.5 text-ink-2">
                {t("customers.duplicateBody", {
                  name: duplicates.map((duplicate) => duplicate.name).join(", "),
                  field: textOf(values.email) && duplicates.some((duplicate) => duplicate.email) ? "email" : "phone",
                })}
              </div>
            </div>
          ) : null}

          {fields.map((field) => {
            const id = `${kind}-${field.key}`;
            const value = values[field.key];
            if (field.kind === "switch") {
              return (
                <Field key={field.key} label={field.label} hint={field.hint} className={field.full ? "sm:col-span-2" : undefined}>
                  <div className="flex items-center gap-2.5 pt-1">
                    <Switch
                      checked={Boolean(value)}
                      onChange={(next) => setValues((state) => ({ ...state, [field.key]: next }))}
                      label={field.label}
                    />
                    <span className="text-[12.5px] text-ink-2">{Boolean(value) ? t("products.stockOn") : t("products.stockOff")}</span>
                  </div>
                </Field>
              );
            }
            if (field.kind === "tags") {
              const chosen = Array.isArray(value) ? (value as string[]) : [];
              return (
                <Field key={field.key} label={field.label} hint={field.hint} htmlFor={`${id}-new`} className="sm:col-span-2">
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {catalog.tags.map((tag) => (
                      <button
                        key={tag.id}
                        type="button"
                        className={cn("badge", chosen.includes(tag.name) ? "badge-accent" : "badge-neutral")}
                        aria-pressed={chosen.includes(tag.name)}
                        onClick={() => toggleTag(field, tag.name)}
                      >
                        {tag.name}
                      </button>
                    ))}
                  </div>
                  <Input
                    id={`${id}-new`}
                    className="mt-2"
                    placeholder={t("customers.field.tags")}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      addTag(field, event.currentTarget.value);
                      event.currentTarget.value = "";
                    }}
                  />
                  {chosen.length > 0 ? (
                    <p className="hint">{chosen.join(", ")}</p>
                  ) : null}
                </Field>
              );
            }
            if (field.kind === "select") {
              const options = fieldSelectOptions(field);
              const canCreate = dynamicOptions && (field.key === "category" || field.key === "unit");
              return (
                <Field key={field.key} label={field.label} hint={field.hint} htmlFor={id} className={field.full ? "sm:col-span-2" : undefined}>
                  <div className="flex items-center gap-1.5">
                    <Select
                      id={id}
                      value={textOf(value)}
                      onChange={(event) => setValues((state) => ({ ...state, [field.key]: event.target.value }))}
                    >
                      <option value="">{t("common.none")}</option>
                      {options.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                    {canCreate ? (
                      <button
                        type="button"
                        className="icon-btn h-9 w-9 shrink-0"
                        aria-label={t("products.inlineNew", { kind: field.label })}
                        onClick={() => setInline({ field, name: "" })}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>
                </Field>
              );
            }
            if (field.kind === "textarea") {
              return (
                <Field key={field.key} label={field.label} hint={field.hint} htmlFor={id} className="sm:col-span-2">
                  <textarea
                    id={id}
                    className="input"
                    rows={3}
                    value={textOf(value)}
                    placeholder={field.placeholder}
                    onChange={(event) => setValues((state) => ({ ...state, [field.key]: event.target.value }))}
                  />
                </Field>
              );
            }
            const inputMode = field.kind === "money" ? "decimal" : field.kind === "integer" ? "numeric" : undefined;
            return (
              <Field
                key={field.key}
                label={field.required ? `${field.label} *` : field.label}
                hint={field.hint}
                htmlFor={id}
                className={field.full ? "sm:col-span-2" : undefined}
              >
                <Input
                  id={id}
                  type={field.kind === "email" ? "email" : field.kind === "tel" ? "tel" : "text"}
                  inputMode={inputMode}
                  required={field.required}
                  value={textOf(value)}
                  placeholder={field.placeholder}
                  onChange={(event) => setValues((state) => ({ ...state, [field.key]: event.target.value }))}
                  onBlur={() => {
                    if (field.key === "phone" || field.key === "email") void checkDuplicates();
                  }}
                />
              </Field>
            );
          })}

          {kind === "products" ? (
            <div className="sm:col-span-2">
              <Field label={t("products.field.variants")} hint={t("products.field.variantsHint")}>
                <div className="space-y-2 pt-1">
                  {variants.map((variant, index) => (
                    <div key={index} className="grid grid-cols-[1fr_1fr_0.7fr_auto] gap-2">
                      <Input
                        aria-label={`${t("products.field.variantName")} ${index + 1}`}
                        placeholder={t("products.field.variantName")}
                        value={variant.name}
                        onChange={(event) =>
                          setVariants((current) =>
                            current.map((entry, position) => (position === index ? { ...entry, name: event.target.value } : entry)),
                          )
                        }
                      />
                      <Input
                        aria-label={`SKU ${index + 1}`}
                        placeholder={t("products.field.sku")}
                        value={variant.sku}
                        onChange={(event) =>
                          setVariants((current) =>
                            current.map((entry, position) => (position === index ? { ...entry, sku: event.target.value } : entry)),
                          )
                        }
                      />
                      <Input
                        aria-label={`${t("products.field.price")} ${index + 1}`}
                        inputMode="decimal"
                        placeholder={t("products.field.price")}
                        value={variant.price}
                        onChange={(event) =>
                          setVariants((current) =>
                            current.map((entry, position) => (position === index ? { ...entry, price: event.target.value } : entry)),
                          )
                        }
                      />
                      <button
                        type="button"
                        className="icon-btn h-9 w-9"
                        aria-label={`${t("common.remove")} ${index + 1}`}
                        onClick={() => setVariants((current) => current.filter((_, position) => position !== index))}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setVariants((current) => [...current, { name: "", sku: "", price: "" }])}
                  >
                    <Plus aria-hidden /> {t("products.variant.add")}
                  </Button>
                </div>
              </Field>
            </div>
          ) : null}

          {customFieldEntity && definitions.length > 0 ? (
            <div className="sm:col-span-2">
              <div className="mb-1 text-[12px] font-semibold text-ink">{t("fields.custom")}</div>
              <p className="hint mb-2">{t("fields.customHint")}</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {definitions.map((definition) => {
                  const id = `${kind}-custom-${definition.key}`;
                  const value = custom[definition.key];
                  if (definition.kind === "checkbox") {
                    return (
                      <Field key={definition.key} label={definition.label}>
                        <div className="pt-1">
                          <Switch
                            checked={Boolean(value)}
                            onChange={(next) => setCustom((state) => ({ ...state, [definition.key]: next }))}
                            label={definition.label}
                          />
                        </div>
                      </Field>
                    );
                  }
                  if (definition.kind === "select") {
                    return (
                      <Field key={definition.key} label={definition.label} htmlFor={id}>
                        <Select
                          id={id}
                          value={textOf(value)}
                          onChange={(event) => setCustom((state) => ({ ...state, [definition.key]: event.target.value }))}
                        >
                          <option value="">{t("common.none")}</option>
                          {definition.options.map((option) => (
                            <option key={option} value={option}>
                              {option}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    );
                  }
                  return (
                    <Field key={definition.key} label={definition.label} htmlFor={id}>
                      <Input
                        id={id}
                        type={definition.kind === "date" ? "date" : "text"}
                        inputMode={definition.kind === "number" ? "decimal" : undefined}
                        value={textOf(value)}
                        onChange={(event) => setCustom((state) => ({ ...state, [definition.key]: event.target.value }))}
                      />
                    </Field>
                  );
                })}
              </div>
            </div>
          ) : null}

          {formError ? (
            <p className="text-[12px] font-medium text-[var(--bad)] sm:col-span-2" role="alert">
              {formError}
            </p>
          ) : null}
          <button type="submit" hidden />
        </form>
      </Sheet>

      {/* ---------------------------------------------------- inline create */}
      <Dialog open={inline !== null} onClose={() => setInline(null)} label={t("products.inlineNew", { kind: inline?.field.label ?? "" })} width={420}>
        {inline ? (
          <div className="p-5">
            <h2 className="text-[15px] font-semibold text-ink">{t("products.inlineNew", { kind: inline.field.label })}</h2>
            <Field label={t("products.inlineName", { kind: inline.field.label })} htmlFor="inline-name" className="mt-3">
              <Input
                id="inline-name"
                autoFocus
                value={inline.name}
                onChange={(event) => setInline({ ...inline, name: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void createInline();
                  }
                }}
              />
            </Field>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setInline(null)}>
                {t("common.cancel")}
              </Button>
              <Button variant="primary" onClick={() => void createInline()} disabled={inline.name.trim() === ""}>
                {t("products.inlineAdd", { kind: inline.field.label })}
              </Button>
            </div>
          </div>
        ) : null}
      </Dialog>

      {/* --------------------------------------------------- saved view name */}
      <Dialog open={viewDialog} onClose={() => setViewDialog(false)} label={t("list.saveView")} width={420}>
        <div className="p-5">
          <h2 className="text-[15px] font-semibold text-ink">{t("list.saveView")}</h2>
          <Field label={t("list.viewName")} htmlFor="view-name" className="mt-3">
            <Input
              id="view-name"
              autoFocus
              placeholder={t("list.viewNamePlaceholder")}
              value={viewName}
              onChange={(event) => setViewName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void saveView();
                }
              }}
            />
          </Field>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setViewDialog(false)}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" onClick={() => void saveView()} disabled={viewName.trim() === ""}>
              {t("common.save")}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* ------------------------------------------------------- field admin */}
      <Sheet
        open={fieldsDialog}
        onClose={() => setFieldsDialog(false)}
        title={t("fields.custom")}
        description={t("fields.customHint")}
        footer={
          <div className="flex justify-end">
            <Button onClick={() => setFieldsDialog(false)}>{t("common.close")}</Button>
          </div>
        }
      >
        <div className="space-y-2">
          {definitions.length === 0 ? <p className="text-[12.5px] text-muted">{t("fields.none")}</p> : null}
          {definitions.map((definition) => (
            <div key={definition.id} className="flex items-center justify-between rounded-[9px] border border-line px-3 py-2">
              <span className="text-[12.5px] text-ink">{definition.label}</span>
              <Badge tone="neutral">{t(`fields.type.${definition.kind}`)}</Badge>
            </div>
          ))}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <Field label={t("fields.label")} htmlFor="new-field-label">
            <Input
              id="new-field-label"
              value={newField.label}
              onChange={(event) => setNewField((state) => ({ ...state, label: event.target.value }))}
            />
          </Field>
          <Field label={t("fields.type")} htmlFor="new-field-kind">
            <Select
              id="new-field-kind"
              value={newField.kind}
              onChange={(event) => setNewField((state) => ({ ...state, kind: event.target.value }))}
            >
              {(["text", "number", "date", "select", "checkbox"] as const).map((kindName) => (
                <option key={kindName} value={kindName}>
                  {t(`fields.type.${kindName}`)}
                </option>
              ))}
            </Select>
          </Field>
          {newField.kind === "select" ? (
            <Field label={t("fields.options")} hint={t("fields.optionsHint")} htmlFor="new-field-options" className="col-span-2">
              <Input
                id="new-field-options"
                value={newField.options}
                onChange={(event) => setNewField((state) => ({ ...state, options: event.target.value }))}
              />
            </Field>
          ) : null}
          <div className="col-span-2 flex justify-end">
            <Button size="sm" onClick={() => void addField()} disabled={newField.label.trim() === ""}>
              <Plus aria-hidden /> {t("fields.new")}
            </Button>
          </div>
        </div>
      </Sheet>
    </>
  );
}
