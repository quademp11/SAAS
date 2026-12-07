"use client";

import { RecordsScreen, type RecordColumn, type RecordField } from "@/components/records/records-screen";
import { t } from "@/lib/i18n";
import { useActiveBusiness } from "@/lib/live-business";

const COLUMNS: RecordColumn[] = [
  { key: "name", label: t("suppliers.col.name"), sort: "name" },
  {
    key: "contact",
    label: t("suppliers.col.contact"),
    render: (row) => (
      <span className="block">
        <span className="block text-[12.5px] text-ink">{String(row.phone ?? "") || "—"}</span>
        <span className="block text-[11.5px] text-muted">{String(row.email ?? "") || ""}</span>
      </span>
    ),
  },
  { key: "notes", label: t("suppliers.col.notes"), hideBelow: "md" },
];

const FIELDS: RecordField[] = [
  { key: "name", label: t("suppliers.field.name"), kind: "text", required: true },
  { key: "phone", label: t("suppliers.field.phone"), kind: "tel" },
  { key: "email", label: t("suppliers.field.email"), kind: "email" },
  { key: "address", label: t("suppliers.field.address"), kind: "textarea" },
  { key: "notes", label: t("suppliers.field.notes"), kind: "textarea" },
];

const WRITE_ROLES = ["owner", "admin", "manager"];
const EXPORT_ROLES = ["owner", "admin", "manager", "accountant"];

export default function SuppliersPage() {
  const { business } = useActiveBusiness();
  const role = business?.role ?? "viewer";
  return (
    <RecordsScreen
      kind="suppliers"
      eyebrow={t("suppliers.eyebrow")}
      title={t("suppliers.title")}
      subtitle={t("suppliers.subtitle")}
      searchPlaceholder={t("suppliers.searchPlaceholder")}
      emptyTitle={t("suppliers.emptyTitle")}
      emptyBody={t("suppliers.emptyBody")}
      columns={COLUMNS}
      fields={FIELDS}
      canWrite={WRITE_ROLES.includes(role)}
      canExport={EXPORT_ROLES.includes(role)}
      canManageFields={false}
      customFieldEntity={null}
    />
  );
}
