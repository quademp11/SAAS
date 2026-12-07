"use client";

import { Badge } from "@/components/ui";
import { RecordsScreen, type RecordColumn, type RecordField } from "@/components/records/records-screen";
import { t } from "@/lib/i18n";
import { useActiveBusiness } from "@/lib/live-business";

const COLUMNS: RecordColumn[] = [
  { key: "name", label: t("customers.col.name"), sort: "name" },
  {
    key: "contact",
    label: t("customers.col.contact"),
    render: (row) => (
      <span className="block">
        <span className="block text-[12.5px] text-ink">{String(row.phone ?? "") || "—"}</span>
        <span className="block text-[11.5px] text-muted">{String(row.email ?? "") || ""}</span>
      </span>
    ),
  },
  { key: "taxNumber", label: t("customers.col.taxNumber"), hideBelow: "md" },
  { key: "creditLimitMinor", label: t("customers.col.creditLimit"), money: true, numeric: true, sort: "credit_limit_minor", hideBelow: "md" },
  {
    key: "paymentTermsDays",
    label: t("customers.col.terms"),
    hideBelow: "lg",
    render: (row) => (Number(row.paymentTermsDays) > 0 ? `${Number(row.paymentTermsDays)}d` : "—"),
  },
  {
    key: "tags",
    label: t("customers.col.tags"),
    hideBelow: "lg",
    render: (row) => {
      const tags = Array.isArray(row.tags) ? (row.tags as string[]) : [];
      return tags.length === 0 ? (
        <span className="text-muted">—</span>
      ) : (
        <span className="flex flex-wrap gap-1">
          {tags.slice(0, 3).map((tag) => (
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
  { key: "name", label: t("customers.field.name"), kind: "text", required: true, placeholder: "Amina Traders" },
  { key: "phone", label: t("customers.field.phone"), kind: "tel", placeholder: "+971 50 000 0000" },
  { key: "email", label: t("customers.field.email"), kind: "email" },
  { key: "taxNumber", label: t("customers.field.taxNumber"), kind: "text" },
  { key: "address", label: t("customers.field.address"), kind: "textarea" },
  { key: "creditLimit", apiKey: "creditLimitMinor", label: t("customers.field.creditLimit"), kind: "money" },
  { key: "paymentTermsDays", label: t("customers.field.paymentTermsDays"), kind: "integer" },
  { key: "notes", label: t("customers.field.notes"), kind: "textarea" },
  { key: "tags", label: t("customers.field.tags"), kind: "tags" },
];

const WRITE_ROLES = ["owner", "admin", "manager", "sales"];
const EXPORT_ROLES = ["owner", "admin", "manager", "sales", "accountant"];

export default function CustomersPage() {
  const { business } = useActiveBusiness();
  const role = business?.role ?? "viewer";
  return (
    <RecordsScreen
      kind="customers"
      eyebrow={t("customers.eyebrow")}
      title={t("customers.title")}
      subtitle={t("customers.subtitle")}
      searchPlaceholder={t("customers.searchPlaceholder")}
      emptyTitle={t("customers.emptyTitle")}
      emptyBody={t("customers.emptyBody")}
      columns={COLUMNS}
      fields={FIELDS}
      canWrite={WRITE_ROLES.includes(role)}
      canExport={EXPORT_ROLES.includes(role)}
      canManageFields={role === "owner" || role === "admin"}
      customFieldEntity="customer"
    />
  );
}
