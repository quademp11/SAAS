/**
 * Shared list plumbing for customers, products and suppliers: one parser for
 * pagination, sorting, search and the archive filter, and one export writer for
 * CSV and Excel so a list and its export cannot disagree about a row.
 */

import { ValidationError } from "./errors";

export type ListParams = {
  page: number;
  pageSize: number;
  sort: string;
  dir: "asc" | "desc";
  q: string;
  archived: "active" | "archived" | "all";
  tag: string;
  categoryId: string;
};

export function parseListParams(
  url: URL,
  options: { sorts: readonly string[]; defaultSort: string; maxPageSize?: number },
): ListParams {
  const number = (value: string | null, fallback: number, min: number, max: number) => {
    if (value === null || value.trim() === "") return fallback;
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
      throw new ValidationError(`Expected a whole number between ${min} and ${max}`);
    }
    return parsed;
  };

  const sort = url.searchParams.get("sort") ?? options.defaultSort;
  if (!options.sorts.includes(sort)) throw new ValidationError(`Unknown sort column: ${sort}`);
  const dir = url.searchParams.get("dir") === "desc" ? "desc" : "asc";
  const archivedParam = url.searchParams.get("archived") ?? "active";
  if (!["active", "archived", "all"].includes(archivedParam)) {
    throw new ValidationError("archived must be active, archived or all");
  }

  return {
    page: number(url.searchParams.get("page"), 1, 1, 100_000),
    pageSize: number(url.searchParams.get("pageSize"), 25, 1, options.maxPageSize ?? 200),
    sort,
    dir,
    q: (url.searchParams.get("q") ?? "").trim().slice(0, 100),
    archived: archivedParam as ListParams["archived"],
    tag: (url.searchParams.get("tag") ?? "").trim().slice(0, 40),
    categoryId: (url.searchParams.get("categoryId") ?? "").trim(),
  };
}

export function offsetFor(params: ListParams): number {
  return (params.page - 1) * params.pageSize;
}

export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
}

export type ExportColumn = { key: string; label: string };

export type ExportRow = Record<string, string | number | boolean | null | string[]>;

function cellValue(value: ExportRow[string]): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "boolean") return value ? "yes" : "no";
  return String(value);
}

export function toCsv(columns: readonly ExportColumn[], rows: readonly ExportRow[]): string {
  const escape = (text: string) => (/[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  const lines = [columns.map((column) => escape(column.label)).join(",")];
  for (const row of rows) {
    lines.push(columns.map((column) => escape(cellValue(row[column.key]))).join(","));
  }
  // A BOM makes Excel open UTF-8 names correctly.
  return `\ufeff${lines.join("\r\n")}\r\n`;
}

export async function toXlsx(
  columns: readonly ExportColumn[],
  rows: readonly ExportRow[],
  sheetName: string,
): Promise<Uint8Array> {
  const XLSX = await import("xlsx");
  const sheetRows = [
    columns.map((column) => column.label),
    ...rows.map((row) => columns.map((column) => cellValue(row[column.key]))),
  ];
  const sheet = XLSX.utils.aoa_to_sheet(sheetRows);
  sheet["!cols"] = columns.map((column) => ({ wch: Math.max(12, column.label.length + 2) }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName.slice(0, 31) || "Export");
  const buffer = XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new Uint8Array(buffer);
}

export function safeFileName(name: string): string {
  return name.replace(/[^a-z0-9._-]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase() || "export";
}
