"use client";

import { Badge } from "@/components/ui";
import { RecordsScreen, type RecordColumn, type RecordField } from "@/components/records/records-screen";
import { t } from "@/lib/i18n";
import { useActiveBusiness } from "@/lib/live-business";

const COLUMNS: RecordColumn[] = [
  { key: "name", label: t("products.col.name"), sort: "name" },
  { key: "sku", label: t("products.col.sku"), sort: "sku", hideBelow: "md" },
  { key: "categoryName", label: t("products.col.category"), hideBelow: "md" },
  { key: "priceMinor", label: t("products.col.price"), money: true, numeric: true, sort: "price_minor" },
  { key: "costMinor", label: t("products.col.cost"), money: true, numeric: true, sort: "cost_minor", hideBelow: "lg" },
  { key: "taxRateName", label: t("products.col.taxRate"), hideBelow: "lg" },
  {
    key: "trackStock",
    label: t("products.col.stock"),
    hideBelow: "lg",
    render: (row) => (
      <Badge tone={row.trackStock ? "info" : "neutral"}>
        {row.trackStock ? t("products.stockOn") : t("products.stockOff")}
      </Badge>
    ),
  },
  {
    key: "tags",
    label: t("customers.field.tags"),
    hideBelow: "lg",
    render: (row) => {
      const tags = Array.isArray(row.tags) ? (row.tags as string[]) : [];
      return tags.length === 0 ? (
        <span className="text-muted">—</span>
      ) : (
        <span className="flex flex-wrap gap-1">
          {tags.slice(0, 2).map((tag) => (
            <Badge key={tag} tone="neutral">
              {tag}
            </Badge>
          ))}
        </span>
      );
    },
  },
];

const FIELDS: RecordField[] = [
  { key: "name", label: t("products.field.name"), kind: "text", required: true },
  { key: "sku", label: t("products.field.sku"), kind: "text" },
  { key: "barcode", label: t("products.field.barcode"), kind: "text" },
  { key: "category", apiKey: "categoryId", label: t("products.field.category"), kind: "select" },
  { key: "unit", label: t("products.field.unit"), kind: "select" },
  { key: "taxRate", apiKey: "taxRateId", label: t("products.field.taxRate"), kind: "select" },
  { key: "price", apiKey: "priceMinor", label: t("products.field.price"), kind: "money" },
  { key: "cost", apiKey: "costMinor", label: t("products.field.cost"), kind: "money" },
  {
    key: "trackStock",
    label: t("products.field.trackStock"),
    kind: "switch",
    hint: t("products.field.trackStockHint"),
    full: true,
  },
  { key: "tags", label: t("products.field.tags"), kind: "tags" },
];

const WRITE_ROLES = ["owner", "admin", "manager"];
const EXPORT_ROLES = ["owner", "admin", "manager", "accountant"];

export default function ProductsPage() {
  const { business } = useActiveBusiness();
  const role = business?.role ?? "viewer";
  return (
    <RecordsScreen
      kind="products"
      eyebrow={t("products.eyebrow")}
      title={t("products.title")}
      subtitle={t("products.subtitle")}
      searchPlaceholder={t("products.searchPlaceholder")}
      emptyTitle={t("products.emptyTitle")}
      emptyBody={t("products.emptyBody")}
      columns={COLUMNS}
      fields={FIELDS}
      canWrite={WRITE_ROLES.includes(role)}
      canExport={EXPORT_ROLES.includes(role)}
      canManageFields={role === "owner" || role === "admin"}
      customFieldEntity="product"
      dynamicOptions
    />
  );
}
